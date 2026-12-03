import type { ListedSkill, SkillEntry, SkillFile, SkillListing, SkillSource, SkippedSkill } from "../../src/index.ts";
import { skillDigest } from "../../src/index.ts";

/**
 * A skill source over files in memory, for tests. `add` puts a skill in with its files and lists them with their real
 * sizes and digests, and writes the name and the description into its `SKILL.md` as quoted YAML; `serve` changes what a read gives without changing the listing; `reads` counts the reads.
 */
export class MemorySkillSource implements SkillSource {
  public readonly origin: string;
  public readonly reads: string[] = [];
  public lists = 0;
  public listFailure: string | undefined;
  public readFailure: string | undefined;
  public withDigests = true;
  public readonly skipped: SkippedSkill[] = [];
  private readonly listed: ListedSkill[] = [];
  private readonly bodies = new Map<string, Uint8Array>();
  private readonly encoder = new TextEncoder();

  public constructor(origin: string) {
    this.origin = origin;
  }

  public add(path: string, description: string, files: Record<string, string> = {}): this {
    const name = path.split("/").at(-1) ?? path;

    const all = {
      "SKILL.md": `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n`,
      ...files,
    };

    const listedFiles: SkillFile[] = [];

    for (const [file, text] of Object.entries(all)) {
      const bytes = this.encoder.encode(text);

      this.bodies.set(`${path}\n${file}`, bytes);

      listedFiles.push({
        path: file,
        size: bytes.byteLength,
        ...(this.withDigests ? { digest: skillDigest(bytes) } : {}),
      });
    }

    this.listed.push({ path, name, description, files: listedFiles });

    return this;
  }

  public addListed(skill: ListedSkill): this {
    this.listed.push(skill);

    return this;
  }

  public serve(path: string, file: string, text: string): void {
    this.bodies.set(`${path}\n${file}`, this.encoder.encode(text));
  }

  public async list(): Promise<SkillListing> {
    this.lists += 1;

    if (this.listFailure !== undefined) throw new Error(this.listFailure);

    return { skills: this.listed, skipped: this.skipped };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    this.reads.push(`${skill.id}/${file.path}`);

    if (this.readFailure !== undefined) throw new Error(this.readFailure);

    const bytes = this.bodies.get(`${skill.path}\n${file.path}`);

    if (bytes === undefined) throw new Error("no such file");

    return bytes;
  }
}
