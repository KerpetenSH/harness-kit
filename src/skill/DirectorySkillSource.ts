import type { Stats } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { SkillLibrary } from "./SkillLibrary.ts";
import { skillDigest, skillFrontmatter } from "./skill-utils.ts";
import type {
  DirectorySkillRead,
  DirectorySkillSourceOptions,
  ListedSkill,
  SkillEntry,
  SkillFile,
  SkillListing,
  SkillSource,
  SkippedSkill,
} from "./types/skill.ts";

/**
 * Skills from a folder on disk: every folder directly in it that holds a `SKILL.md` is one skill, named as its folder.
 * It lists regular files only, so a link is never followed, and its messages name paths inside the folder only.
 */
export class DirectorySkillSource implements SkillSource {
  public readonly origin: string;
  private readonly root: string;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  public constructor(options: DirectorySkillSourceOptions) {
    this.origin = options.origin;
    this.root = resolve(options.path);
  }

  public async list(): Promise<SkillListing> {
    const skills: ListedSkill[] = [];
    const skipped: SkippedSkill[] = [];

    for (const name of await this.folders()) {
      const read = await this.skill(name);

      if (read === undefined) continue;

      if (read.ok) skills.push(read.skill);
      else skipped.push({ origin: this.origin, path: name, reason: read.reason });
    }

    return { skills, skipped };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const shown = `${skill.path}/${file.path}`;
    const path = join(this.root, skill.path, file.path);
    const stats = await this.stats(path);

    if (stats === undefined || !stats.isFile()) throw new Error(`${shown} is not a regular file in the skills folder`);

    if (stats.size > SkillLibrary.LIMITS.maxSkillBytes) {
      throw new Error(`${shown} is larger than ${SkillLibrary.LIMITS.maxSkillBytes} bytes`);
    }

    return new Uint8Array(await readFile(path));
  }

  private async folders(): Promise<readonly string[]> {
    try {
      const entries = await readdir(this.root, { withFileTypes: true });

      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      throw new Error(`the skills folder of ${this.origin} cannot be read (${this.code(error)})`);
    }
  }

  private async skill(name: string): Promise<DirectorySkillRead | undefined> {
    const folder = join(this.root, name);
    const manifest = join(folder, SkillLibrary.MANIFEST);
    const shown = `${name}/${SkillLibrary.MANIFEST}`;
    const max = SkillLibrary.LIMITS.maxSkillBytes;
    const stats = await this.stats(manifest);

    if (stats === undefined) return undefined;
    if (!stats.isFile()) return { ok: false, reason: `${shown} is not a regular file` };
    if (stats.size > max) return { ok: false, reason: `${shown} is larger than ${max} bytes` };

    const bytes = new Uint8Array(await readFile(manifest));
    let text: string;

    try {
      text = this.decoder.decode(bytes);
    } catch {
      return { ok: false, reason: `${shown} is not UTF-8 text` };
    }

    const frontmatter = skillFrontmatter(text);

    if (!frontmatter.ok) return { ok: false, reason: `${shown}: ${frontmatter.reason}` };

    if (frontmatter.name !== name) {
      return {
        ok: false,
        reason: `${shown}: the name ${JSON.stringify(frontmatter.name)} is not the name of its folder, ${JSON.stringify(name)}`,
      };
    }

    const files: SkillFile[] = [];

    for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;

      if (files.length === SkillLibrary.LIMITS.maxFiles) {
        return { ok: false, reason: `the skill has more than ${SkillLibrary.LIMITS.maxFiles} files` };
      }

      const path = join(entry.parentPath, entry.name);
      const inside = relative(folder, path).split(sep).join("/");

      if (inside === SkillLibrary.MANIFEST) {
        files.push({ path: inside, size: bytes.byteLength, digest: skillDigest(bytes) });

        continue;
      }

      const size = (await this.stats(path))?.size;

      if (size !== undefined) files.push({ path: inside, size });
    }

    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return { ok: true, skill: { path: name, name, description: frontmatter.description, files } };
  }

  private async stats(path: string): Promise<Stats | undefined> {
    try {
      return await lstat(path);
    } catch (error) {
      if (this.code(error) === "ENOENT" || this.code(error) === "ENOTDIR") return undefined;

      throw new Error(`a file of the skills folder of ${this.origin} cannot be read (${this.code(error)})`);
    }
  }

  private code(error: unknown): string {
    return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown error";
  }
}
