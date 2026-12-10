import type { Stats } from "node:fs";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { SkillLibrary } from "./SkillLibrary.ts";
import { skillDigest, skillFrontmatter } from "./skill-utils.ts";
import type {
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
 * It lists and reads regular files inside the folder only, follows no link in it, and its messages name no other path.
 */
export class DirectorySkillSource implements SkillSource {
  public readonly origin: string;
  private readonly root: string;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  public constructor(options: DirectorySkillSourceOptions) {
    if (typeof options.path !== "string" || options.path.trim() === "") {
      throw new Error(`the skills folder of ${options.origin} has no path; pass "." for the working directory`);
    }

    this.origin = options.origin;
    this.root = resolve(options.path);
  }

  public async list(): Promise<SkillListing> {
    const skills: ListedSkill[] = [];
    const skipped: SkippedSkill[] = [];

    for (const name of await this.folders()) {
      try {
        const skill = await this.skill(name, skipped);

        if (skill !== undefined) skills.push(skill);
      } catch (error) {
        skipped.push({ origin: this.origin, path: name, reason: `the skill cannot be read (${this.code(error)})` });
      }
    }

    return { skills, skipped };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const shown = `${skill.path}/${file.path}`;
    const max = SkillLibrary.LIMITS.maxSkillBytes;
    let bytes: Uint8Array | "large" | undefined;

    try {
      bytes = await this.bytes(shown.split("/"), max);
    } catch (error) {
      throw new Error(`${shown} cannot be read (${this.code(error)})`);
    }

    if (bytes === undefined) throw new Error(`${shown} is not a regular file in the skills folder`);
    if (bytes === "large") throw new Error(`${shown} is larger than ${max} bytes`);

    return bytes;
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

  private async skill(name: string, skipped: SkippedSkill[]): Promise<ListedSkill | undefined> {
    const folder = join(this.root, name);
    const shown = `${name}/${SkillLibrary.MANIFEST}`;
    const max = SkillLibrary.LIMITS.maxSkillBytes;
    const skip = (reason: string): undefined => void skipped.push({ origin: this.origin, path: name, reason });
    const direct = await readdir(folder, { withFileTypes: true });
    const manifest = direct.find((entry) => entry.name === SkillLibrary.MANIFEST);

    if (manifest === undefined) return undefined;

    const bytes = manifest.isFile() ? await this.bytes([name, SkillLibrary.MANIFEST], max) : undefined;

    if (bytes === undefined) return skip(`${shown} is not a regular file`);
    if (bytes === "large") return skip(`${shown} is larger than ${max} bytes`);

    let text: string;

    try {
      text = this.decoder.decode(bytes);
    } catch {
      return skip(`${shown} is not UTF-8 text`);
    }

    const frontmatter = skillFrontmatter(text);

    if (!frontmatter.ok) return skip(`${shown}: ${frontmatter.reason}`);

    if (frontmatter.name !== name) {
      return skip(
        `${shown}: the name ${JSON.stringify(frontmatter.name)} is not the name of its folder, ${JSON.stringify(name)}`,
      );
    }

    const inside = await this.inside(folder);

    if (inside === undefined) return skip(`the skill has more than ${SkillLibrary.LIMITS.maxFiles} files`);

    const files: SkillFile[] = [];

    for (const path of inside) {
      if (path === SkillLibrary.MANIFEST) {
        files.push({ path, size: bytes.byteLength, digest: skillDigest(bytes) });

        continue;
      }

      const stats = await this.stats(join(folder, ...path.split("/")));

      if (stats?.isFile() === true) files.push({ path, size: stats.size });
    }

    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return { path: name, name, description: frontmatter.description, files };
  }

  /**
   * The paths of the regular files in `folder` and the folders in it, with `/` between their parts; `undefined` when
   * there are more than the file limit. A link is not a folder here, so the walk never leaves `folder`.
   */
  private async inside(folder: string): Promise<readonly string[] | undefined> {
    const found: string[] = [];
    const waiting = [""];

    for (let at = waiting.shift(); at !== undefined; at = waiting.shift()) {
      for (const entry of await readdir(join(folder, ...at.split("/")), { withFileTypes: true })) {
        const path = at === "" ? entry.name : `${at}/${entry.name}`;

        if (entry.isDirectory()) waiting.push(path);

        if (!entry.isFile()) continue;

        if (found.length === SkillLibrary.LIMITS.maxFiles) return undefined;

        found.push(path);
      }
    }

    return found;
  }

  /**
   * The bytes of the regular file at `segments` inside the folder, `"large"` when it holds more than `max` bytes, and
   * `undefined` when the segments leave the folder, pass a link or name no regular file. It reads the file it checked.
   */
  private async bytes(segments: readonly string[], max: number): Promise<Uint8Array | "large" | undefined> {
    if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || /[\\/\0]/.test(segment))) {
      return undefined;
    }

    try {
      const path = join(await realpath(this.root), ...segments);
      const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));

      try {
        const stats = await handle.stat();

        if (!stats.isFile() || (await realpath(path)) !== path) return undefined;
        if (stats.size > max) return "large";

        return new Uint8Array(await handle.readFile());
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (["ENOENT", "ENOTDIR", "ELOOP"].includes(this.code(error))) return undefined;

      throw error;
    }
  }

  private async stats(path: string): Promise<Stats | undefined> {
    try {
      return await lstat(path);
    } catch (error) {
      if (this.code(error) === "ENOENT" || this.code(error) === "ENOTDIR") return undefined;

      throw error;
    }
  }

  private code(error: unknown): string {
    return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "unknown error";
  }
}
