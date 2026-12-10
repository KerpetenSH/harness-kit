/**
 * One file of a skill as its source lists it. `path` is from the skill's own folder, with `/` between its parts.
 * `digest`, when the source knows it without reading the file, is `sha256:<hex>` of the raw bytes.
 */
export interface SkillFile {
  readonly path: string;
  readonly size: number;
  readonly digest?: string;
}

/**
 * A skill as a source lists it: the name and description of its `SKILL.md` and its files, no file body. `path` is
 * where the skill is inside its source, with `/` between its parts.
 */
export interface ListedSkill {
  readonly path: string;
  readonly name: string;
  readonly description: string;
  readonly files: readonly SkillFile[];
}

/** A skill a source found and left out, with the reason a person reads. */
export interface SkippedSkill {
  readonly origin: string;
  readonly path: string;
  readonly reason: string;
}

export interface SkillListing {
  readonly skills: readonly ListedSkill[];
  readonly skipped: readonly SkippedSkill[];
}

/**
 * A skill of a `SkillLibrary`: what its source listed, the `origin` of that source and the `id` the model names it
 * by, `<origin>:<path>`.
 */
export interface SkillEntry extends ListedSkill {
  readonly origin: string;
  readonly id: string;
}

/**
 * Where skills come from: a folder, a commit, a server. A source lists once for a library and reads one whole file
 * at a time; it never writes and runs nothing. `origin` is the short name of the source, chosen by the program and
 * never by the source's own data: lowercase letters, digits and hyphens.
 *
 * `list` throws when the source cannot be reached; `read` throws when the file cannot be read. The messages of both
 * are shown to people and to the model, so a source keeps its secrets out of them.
 */
export interface SkillSource {
  readonly origin: string;
  list(): Promise<SkillListing>;
  read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array>;
}

/** A source that could not list its skills, with the message of its failure. */
export interface UnlistedSource {
  readonly origin: string;
  readonly reason: string;
}

/**
 * The bounds of a `SkillLibrary`. `maxListed` and `maxListChars` bound the list the model gets; `maxFiles` and
 * `maxSkillBytes` bound one skill, and a skill over them is left out.
 */
export interface SkillLimits {
  readonly maxListed: number;
  readonly maxListChars: number;
  readonly maxFiles: number;
  readonly maxSkillBytes: number;
}

export interface SkillLibraryOptions {
  readonly sources: readonly SkillSource[];
  readonly limits?: Partial<SkillLimits>;
}

/**
 * The list of skills for a model's context: one line a skill, its id and its description. `listed` holds the ids of
 * the lines, and `leftOut` counts the skills that did not fit the limits.
 */
export interface SkillCatalog {
  readonly text: string;
  readonly listed: readonly string[];
  readonly leftOut: number;
}

/** One file of a skill as a library read it: the bytes passed the checks, and `digest` is their `sha256:<hex>`. */
export interface SkillDocument {
  readonly skill: SkillEntry;
  readonly file: SkillFile;
  readonly bytes: Uint8Array;
  readonly digest: string;
}

/**
 * What became of one skill in a run. `digest` is the one of its `SKILL.md`, from the listing or from the read, and
 * is left out when neither gave it. `read` says that a file of the skill was read. `closed` is the reason the skill
 * was closed for the run, when a file failed its check.
 */
export interface SkillUse {
  readonly id: string;
  readonly origin: string;
  readonly read: boolean;
  readonly digest?: string;
  readonly closed?: string;
}

/** The name and description of a `SKILL.md`, or the reason its frontmatter cannot be used. */
export type SkillFrontmatter =
  | { readonly ok: true; readonly name: string; readonly description: string }
  | { readonly ok: false; readonly reason: string };

/** What a `DirectorySkillSource` is built with: the short name of the source and the folder its skill folders are in. */
export interface DirectorySkillSourceOptions {
  readonly origin: string;
  readonly path: string;
}

/** One skill folder as a `DirectorySkillSource` read it: the listed skill, or the reason it is left out. */
export type DirectorySkillRead =
  | { readonly ok: true; readonly skill: ListedSkill }
  | { readonly ok: false; readonly reason: string };
