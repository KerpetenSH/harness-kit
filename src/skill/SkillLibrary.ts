import { errorMessage } from "../harness-kit-utils.ts";
import { ToolError } from "../tool/ToolError.ts";
import { skillDigest, skillFrontmatter } from "./skill-utils.ts";
import type {
  ListedSkill,
  SkillCatalog,
  SkillDocument,
  SkillEntry,
  SkillFile,
  SkillLibraryOptions,
  SkillLimits,
  SkillListing,
  SkillSource,
  SkillUse,
  SkippedSkill,
  UnlistedSource,
} from "./types/skill.ts";

/**
 * The skills of one run, from every source the program gives it. A program builds a library, opens it once before the
 * first model call, puts `catalog()` into the model's context and reads files through it from a tool of its own.
 * Skills are data in the Agent Skills format: the library lists and reads, and nothing in a skill is run.
 *
 * `open` asks every source for its list once. A source that fails is kept in `unlisted` and the others stay. A listed
 * skill that cannot be used, for a path, a file list or a size the library does not take, goes to `skipped` beside the
 * ones the source itself left out. Every other skill gets the id `<origin>:<path>`, so two sources can hold a skill
 * of the same name.
 *
 * `read` gets a file whole from its source on the first request and keeps a copy of its own for the run; every
 * caller gets a copy too. The listing is copied when the library opens, so a source that changes its list later
 * changes nothing in the run. The bytes must have the
 * size and, when the listing gave one, the digest of the listing, and a `SKILL.md` must still have the name and the
 * description it was listed with. A file that fails closes its skill for the run. What goes wrong in a read is a
 * `ToolError`, whose message the model can read.
 *
 * One library belongs to one run, so build a new one for every run.
 */
export class SkillLibrary {
  /** The file every skill has, and the one `read` gets when no file is named. */
  public static readonly MANIFEST = "SKILL.md";

  public static readonly LIMITS: SkillLimits = {
    maxListed: 50,
    maxListChars: 10_000,
    maxFiles: 512,
    maxSkillBytes: 16 * 1024 * 1024,
  };

  private static readonly ORIGIN = /^[a-z0-9][a-z0-9-]*$/;

  private static readonly SKILL_PART = /^[A-Za-z0-9._-]+$/;

  private static readonly DIGEST = /^sha256:[0-9a-f]{64}$/;

  private static readonly DRIVE = /^[A-Za-z]:/;

  private static readonly MAX_PATH_CHARS = 400;

  private static readonly MAX_NAMED_FILES = 40;

  public readonly limits: SkillLimits;
  private readonly sources: readonly SkillSource[];
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
  private readonly byId = new Map<string, SkillEntry>();
  private readonly documents = new Map<string, Promise<SkillDocument>>();
  private readonly digests = new Map<string, string>();
  private readonly readIds = new Set<string>();
  private readonly closedIds = new Map<string, string>();
  private left: SkippedSkill[] = [];
  private failed: UnlistedSource[] = [];
  private opening = false;
  private opened = false;

  public constructor(options: SkillLibraryOptions) {
    const origins = new Set<string>();

    for (const source of options.sources) {
      if (!SkillLibrary.ORIGIN.test(source.origin)) {
        throw new Error(
          `a skill source's origin is lowercase letters, digits and hyphens, not ${JSON.stringify(source.origin)}`,
        );
      }

      if (origins.has(source.origin)) throw new Error(`two skill sources have the origin ${source.origin}`);

      origins.add(source.origin);
    }

    this.sources = [...options.sources];

    const given: Partial<SkillLimits> = options.limits ?? {};
    const defaults = SkillLibrary.LIMITS;

    this.limits = {
      maxListed: given.maxListed === undefined ? defaults.maxListed : given.maxListed,
      maxListChars: given.maxListChars === undefined ? defaults.maxListChars : given.maxListChars,
      maxFiles: given.maxFiles === undefined ? defaults.maxFiles : given.maxFiles,
      maxSkillBytes: given.maxSkillBytes === undefined ? defaults.maxSkillBytes : given.maxSkillBytes,
    };

    for (const [name, value] of Object.entries(this.limits)) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error(`the skill limit ${name} is a whole number from 0 up, not ${value}`);
      }
    }
  }

  /** The skills that can be read, ordered by id. */
  public get entries(): readonly SkillEntry[] {
    this.expectOpen();

    return [...this.byId.values()];
  }

  /** The skills that were found and left out, by a source or by the library, each with its reason. */
  public get skipped(): readonly SkippedSkill[] {
    this.expectOpen();

    return this.left;
  }

  /** The sources that could not list. */
  public get unlisted(): readonly UnlistedSource[] {
    this.expectOpen();

    return this.failed;
  }

  /** Lists every source once. The library reads no file body; a source may read each `SKILL.md` to list it. A library is opened once. */
  public async open(): Promise<void> {
    if (this.opening) throw new Error("the skill library is already open");

    this.opening = true;

    const listings = await Promise.all(this.sources.map((source) => this.listing(source)));
    const entries: SkillEntry[] = [];

    for (const [index, listing] of listings.entries()) {
      const source = this.sources[index];

      if (source === undefined) continue;

      if ("reason" in listing) {
        this.failed.push(listing);

        continue;
      }

      for (const skipped of listing.skipped) this.left.push({ ...skipped, origin: source.origin });

      const paths = new Set<string>();

      for (const skill of listing.skills) {
        const reason = paths.has(skill.path) ? "the source lists this path twice" : this.unusable(skill);

        if (reason !== undefined) {
          this.left.push({ origin: source.origin, path: String(skill.path), reason });

          continue;
        }

        paths.add(skill.path);

        entries.push({
          path: skill.path,
          name: skill.name,
          description: skill.description,
          files: skill.files.map((file) => ({ ...file })),
          origin: source.origin,
          id: `${source.origin}:${skill.path}`,
        });
      }
    }

    entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    for (const entry of entries) {
      this.byId.set(entry.id, entry);

      const manifest = entry.files.find((file) => file.path === SkillLibrary.MANIFEST);

      if (manifest?.digest !== undefined) this.digests.set(entry.id, manifest.digest);
    }

    this.opened = true;
  }

  /**
   * The list for a model's context: `<id>: <description>` on one line a skill, in the order of the ids, as many as
   * fit the limits. The text is empty when there is no skill. Ids and descriptions are outside data.
   */
  public catalog(): SkillCatalog {
    this.expectOpen();

    const lines: string[] = [];
    const listed: string[] = [];
    let chars = 0;

    for (const entry of this.byId.values()) {
      const line = `${entry.id}: ${entry.description.replace(/\s+/g, " ").trim()}`;
      const added = line.length + (lines.length === 0 ? 0 : 1);

      if (listed.length >= this.limits.maxListed || chars + added > this.limits.maxListChars) continue;

      lines.push(line);
      listed.push(entry.id);
      chars += added;
    }

    return { text: lines.join("\n"), listed, leftOut: this.byId.size - listed.length };
  }

  /**
   * One file of the skill `id`, whole: its `SKILL.md` when no `path` is given. Only a file of the listing can be
   * read. A file is taken from its source once and kept; a read that failed at the source can be asked again.
   */
  public async read(id: string, path: string = SkillLibrary.MANIFEST): Promise<SkillDocument> {
    this.expectOpen();

    const skill = this.byId.get(id);

    if (skill === undefined) {
      throw new ToolError(`no skill has the id ${JSON.stringify(id)}; the ids are the ones of the skill list`);
    }

    this.expectNotClosed(skill);

    const file = skill.files.find((candidate) => candidate.path === path);

    if (file === undefined) {
      throw new ToolError(
        `the skill ${id} has no file ${JSON.stringify(path)}; its files are: ${this.fileNames(skill)}`,
      );
    }

    const key = `${id}\n${path}`;
    let document = this.documents.get(key);

    if (document === undefined) {
      document = this.fetch(skill, file);
      this.documents.set(key, document);
    }

    try {
      const read = await document;

      this.expectNotClosed(skill);

      return { ...read, bytes: new Uint8Array(read.bytes) };
    } catch (error) {
      if (this.documents.get(key) === document) this.documents.delete(key);

      throw error;
    }
  }

  /** The text of one file of the skill `id`, as `read` gets it. A file that is not UTF-8 text is a `ToolError`. */
  public async readText(id: string, path: string = SkillLibrary.MANIFEST): Promise<string> {
    const document = await this.read(id, path);

    try {
      return this.decoder.decode(document.bytes);
    } catch {
      throw new ToolError(`the file ${document.file.path} of the skill ${id} is not UTF-8 text`);
    }
  }

  /** What became of every skill in the run, in the order of the ids: for the report of the run. */
  public uses(): SkillUse[] {
    this.expectOpen();

    return [...this.byId.values()].map((entry) => {
      const digest = this.digests.get(entry.id);
      const closed = this.closedIds.get(entry.id);

      return {
        id: entry.id,
        origin: entry.origin,
        read: this.readIds.has(entry.id),
        ...(digest === undefined ? {} : { digest }),
        ...(closed === undefined ? {} : { closed }),
      };
    });
  }

  private async listing(source: SkillSource): Promise<SkillListing | UnlistedSource> {
    try {
      return await source.list();
    } catch (error) {
      return { origin: source.origin, reason: errorMessage(error) };
    }
  }

  private async fetch(skill: SkillEntry, file: SkillFile): Promise<SkillDocument> {
    const source = this.sources.find((candidate) => candidate.origin === skill.origin);

    if (source === undefined) throw new Error(`the skill ${skill.id} has no source`);

    let bytes: Uint8Array;

    try {
      bytes = new Uint8Array(await source.read(skill, file));
    } catch (error) {
      throw new ToolError(`the file ${file.path} of the skill ${skill.id} cannot be read: ${errorMessage(error)}`);
    }

    if (bytes.byteLength !== file.size) {
      throw this.close(skill, `${file.path} is ${bytes.byteLength} bytes and its listing says ${file.size}`);
    }

    const digest = skillDigest(bytes);

    if (file.digest !== undefined && file.digest !== digest) {
      throw this.close(skill, `${file.path} does not have the digest of its listing`);
    }

    if (file.path === SkillLibrary.MANIFEST) {
      if (!this.listedManifest(skill, bytes)) {
        throw this.close(skill, `${file.path} does not have the name and description of its listing`);
      }

      this.digests.set(skill.id, digest);
    }

    this.readIds.add(skill.id);

    return { skill, file, bytes, digest };
  }

  private listedManifest(skill: SkillEntry, bytes: Uint8Array): boolean {
    let text: string;

    try {
      text = this.decoder.decode(bytes);
    } catch {
      return false;
    }

    const frontmatter = skillFrontmatter(text);

    return (
      frontmatter.ok && frontmatter.name === skill.name.trim() && frontmatter.description === skill.description.trim()
    );
  }

  private close(skill: SkillEntry, reason: string): ToolError {
    if (!this.closedIds.has(skill.id)) this.closedIds.set(skill.id, reason);

    for (const key of [...this.documents.keys()]) {
      if (key.startsWith(`${skill.id}\n`)) this.documents.delete(key);
    }

    return this.closedError(skill);
  }

  private closedError(skill: SkillEntry): ToolError {
    return new ToolError(
      `the skill ${skill.id} failed its check and is closed for this run: ${this.closedIds.get(skill.id)}`,
    );
  }

  private expectNotClosed(skill: SkillEntry): void {
    if (this.closedIds.has(skill.id)) throw this.closedError(skill);
  }

  private expectOpen(): void {
    if (!this.opened) throw new Error("the skill library is not open yet; call open() first and wait for it");
  }

  private fileNames(skill: SkillEntry): string {
    const names = skill.files.slice(0, SkillLibrary.MAX_NAMED_FILES).map((file) => file.path);
    const more = skill.files.length - names.length;

    return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", ");
  }

  private unusable(skill: ListedSkill): string | undefined {
    if (!this.skillPath(skill.path)) return "the path of the skill is not one the library takes";
    if (typeof skill.name !== "string" || skill.name.trim() === "") return "the skill has no name";
    if (typeof skill.description !== "string" || skill.description.trim() === "") return "the skill has no description";

    if (skill.files.length > this.limits.maxFiles) {
      return `the skill has ${skill.files.length} files and a skill takes at most ${this.limits.maxFiles}`;
    }

    const paths = new Set<string>();
    let bytes = 0;

    for (const file of skill.files) {
      if (!this.filePath(file.path)) return `the file path ${JSON.stringify(file.path)} is not one the library takes`;
      if (paths.has(file.path)) return `the file ${file.path} is listed twice`;
      if (!Number.isSafeInteger(file.size) || file.size < 0) return `the file ${file.path} has no size`;

      if (file.digest !== undefined && !SkillLibrary.DIGEST.test(file.digest)) {
        return `the digest of the file ${file.path} is not sha256:<hex>`;
      }

      paths.add(file.path);
      bytes += file.size;
    }

    if (!paths.has(SkillLibrary.MANIFEST)) return `the skill has no ${SkillLibrary.MANIFEST}`;

    if (bytes > this.limits.maxSkillBytes) {
      return `the skill is ${bytes} bytes and a skill takes at most ${this.limits.maxSkillBytes}`;
    }

    return undefined;
  }

  private skillPath(path: unknown): path is string {
    if (typeof path !== "string" || path === "" || path.length > SkillLibrary.MAX_PATH_CHARS) return false;

    return path.split("/").every((part) => SkillLibrary.SKILL_PART.test(part) && part !== "." && part !== "..");
  }

  private filePath(path: unknown): path is string {
    if (typeof path !== "string" || path === "" || path.length > SkillLibrary.MAX_PATH_CHARS) return false;
    if (path.includes("\\") || this.hasControl(path) || SkillLibrary.DRIVE.test(path)) return false;

    return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
  }

  private hasControl(text: string): boolean {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);

      if (code < 0x20 || code === 0x7f) return true;
    }

    return false;
  }
}
