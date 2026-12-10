import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DirectorySkillSource, SkillLibrary, skillDigest, ToolError } from "../../src/index.ts";

const root = mkdtempSync(join(tmpdir(), "kit-skills-"));

function manifest(name: string, description: string): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

function put(path: string, text: string): void {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
}

put("review/SKILL.md", manifest("review", "Reviews code."));
put("review/docs/rules.md", "Be kind.\n");
put("notes/SKILL.md", manifest("other", "Named after another folder."));
put("plain/readme.md", "No skill here.\n");
put("loose.md", "A file beside the skill folders.\n");
mkdirSync(join(root, "linked"));
symlinkSync(join(root, "review/SKILL.md"), join(root, "linked/SKILL.md"));
symlinkSync(join(root, "loose.md"), join(root, "review/link.md"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

function source(path = root): DirectorySkillSource {
  return new DirectorySkillSource({ origin: "plugin-git", path });
}

describe("DirectorySkillSource", () => {
  test("lists every folder with a SKILL.md as a skill, with its regular files, and says why it leaves one out", async () => {
    const listing = await source().list();
    const bytes = new TextEncoder().encode(manifest("review", "Reviews code."));

    expect(listing.skills).toEqual([
      {
        path: "review",
        name: "review",
        description: "Reviews code.",
        files: [
          { path: "SKILL.md", size: bytes.byteLength, digest: skillDigest(bytes) },
          { path: "docs/rules.md", size: 9 },
        ],
      },
    ]);

    expect(listing.skipped).toEqual([
      { origin: "plugin-git", path: "linked", reason: "linked/SKILL.md is not a regular file" },
      {
        origin: "plugin-git",
        path: "notes",
        reason: 'notes/SKILL.md: the name "other" is not the name of its folder, "notes"',
      },
    ]);
  });

  test("a SkillLibrary lists and reads its skills, and closes one whose SKILL.md changed after the listing", async () => {
    const library = new SkillLibrary({ sources: [source()] });

    await library.open();

    expect(library.catalog().text).toBe("plugin-git:review: Reviews code.");
    expect(library.skipped.map((skill) => skill.path)).toEqual(["linked", "notes"]);
    expect(await library.readText("plugin-git:review", "docs/rules.md")).toBe("Be kind.\n");

    put("review/SKILL.md", manifest("review", "Does something else."));

    await expect(library.read("plugin-git:review")).rejects.toBeInstanceOf(ToolError);

    put("review/SKILL.md", manifest("review", "Reviews code."));
  });

  test("a folder that is not there is a source that could not list, and its message holds no path of the machine", async () => {
    const library = new SkillLibrary({ sources: [source(join(root, "gone"))] });

    await library.open();

    expect(library.entries).toEqual([]);

    expect(library.unlisted).toEqual([
      { origin: "plugin-git", reason: "the skills folder of plugin-git cannot be read (ENOENT)" },
    ]);
  });

  test("a read of a file that is no longer a regular file names it by its path in the skill", async () => {
    const skill = {
      origin: "plugin-git",
      id: "plugin-git:review",
      path: "review",
      name: "review",
      description: "x",
      files: [],
    };

    await expect(source().read(skill, { path: "gone.md", size: 1 })).rejects.toThrow(
      "review/gone.md is not a regular file in the skills folder",
    );

    await expect(source().read(skill, { path: "link.md", size: 1 })).rejects.toThrow(
      "review/link.md is not a regular file in the skills folder",
    );
  });
});
