import { describe, expect, test } from "bun:test";
import { SkillLibrary, skillDigest, ToolError } from "../../src/index.ts";
import { MemorySkillSource } from "./MemorySkillSource.ts";

async function opened(...sources: MemorySkillSource[]): Promise<SkillLibrary> {
  const library = new SkillLibrary({ sources });

  await library.open();

  return library;
}

async function failure(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("SkillLibrary", () => {
  test("lists every source once and gives each skill the id of its origin and path, ordered by id", async () => {
    const repo = new MemorySkillSource("repo")
      .add("naming", "How names are chosen.")
      .add("errors", "How errors are raised.");

    const org = new MemorySkillSource("org").add("acme/billing/refunds", "Refund rules.");
    const library = await opened(repo, org);

    expect(library.entries.map((entry) => [entry.id, entry.origin, entry.path, entry.name])).toEqual([
      ["org:acme/billing/refunds", "org", "acme/billing/refunds", "refunds"],
      ["repo:errors", "repo", "errors", "errors"],
      ["repo:naming", "repo", "naming", "naming"],
    ]);

    expect(library.skipped).toEqual([]);
    expect(library.unlisted).toEqual([]);
    expect([repo.lists, org.lists]).toEqual([1, 1]);
    expect([repo.reads, org.reads]).toEqual([[], []]);
  });

  test("two skills of one name from two sources are both listed", async () => {
    const library = await opened(
      new MemorySkillSource("repo").add("errors", "The project's rules."),
      new MemorySkillSource("org").add("errors", "The company's rules."),
    );

    expect(library.entries.map((entry) => entry.id)).toEqual(["org:errors", "repo:errors"]);
    expect(await library.readText("repo:errors")).toContain(`description: "The project's rules."`);
    expect(await library.readText("org:errors")).toContain(`description: "The company's rules."`);
  });

  test("a source that cannot list is kept as unlisted and the other sources stay", async () => {
    const down = new MemorySkillSource("org").add("refunds", "Refund rules.");

    down.listFailure = "the server did not answer in 10 s";

    const library = await opened(new MemorySkillSource("repo").add("errors", "How errors are raised."), down);

    expect(library.entries.map((entry) => entry.id)).toEqual(["repo:errors"]);
    expect(library.unlisted).toEqual([{ origin: "org", reason: "the server did not answer in 10 s" }]);
  });

  test("what a source left out and what the library cannot use are skipped with a reason", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.");

    source.addListed({ path: "errors", name: "errors", description: "Again.", files: [{ path: "SKILL.md", size: 1 }] });

    source.skipped.push({ origin: "elsewhere", path: "broken", reason: "the frontmatter has no name" });
    source.addListed({ path: "../outside", name: "outside", description: "d", files: [{ path: "SKILL.md", size: 1 }] });
    source.addListed({ path: "a b", name: "a b", description: "d", files: [{ path: "SKILL.md", size: 1 }] });

    source.addListed({
      path: "no-manifest",
      name: "no-manifest",
      description: "d",
      files: [{ path: "a.md", size: 1 }],
    });

    source.addListed({ path: "no-text", name: "no-text", description: " ", files: [{ path: "SKILL.md", size: 1 }] });

    source.addListed({
      path: "climbs",
      name: "climbs",
      description: "d",
      files: [
        { path: "SKILL.md", size: 1 },
        { path: "../secret", size: 1 },
      ],
    });

    source.addListed({
      path: "bad-digest",
      name: "bad-digest",
      description: "d",
      files: [{ path: "SKILL.md", size: 1, digest: "md5:abc" }],
    });

    const library = await opened(source);

    expect(library.entries.map((entry) => entry.id)).toEqual(["repo:errors"]);
    expect(await library.readText("repo:errors")).toContain('description: "How errors are raised."');

    expect(library.skipped).toEqual([
      { origin: "repo", path: "broken", reason: "the frontmatter has no name" },
      { origin: "repo", path: "errors", reason: "the source lists this path twice" },
      { origin: "repo", path: "../outside", reason: "the path of the skill is not one the library takes" },
      { origin: "repo", path: "a b", reason: "the path of the skill is not one the library takes" },
      { origin: "repo", path: "no-manifest", reason: "the skill has no SKILL.md" },
      { origin: "repo", path: "no-text", reason: "the skill has no description" },
      { origin: "repo", path: "climbs", reason: 'the file path "../secret" is not one the library takes' },
      { origin: "repo", path: "bad-digest", reason: "the digest of the file SKILL.md is not sha256:<hex>" },
    ]);
  });

  test("a skill over the file or byte limit is skipped", async () => {
    const source = new MemorySkillSource("repo").add("many", "Many files.", { "a.md": "a", "b.md": "b" });

    source.add("big", "A big file.", { "big.md": "x".repeat(200) });

    const library = new SkillLibrary({ sources: [source], limits: { maxFiles: 2, maxSkillBytes: 150 } });

    await library.open();

    expect(library.entries).toEqual([]);

    expect(library.skipped.map((skipped) => [skipped.path, skipped.reason])).toEqual([
      ["many", "the skill has 3 files and a skill takes at most 2"],
      ["big", expect.stringMatching(/^the skill is \d+ bytes and a skill takes at most 150$/)],
    ]);

    expect(library.limits).toEqual({ ...SkillLibrary.LIMITS, maxFiles: 2, maxSkillBytes: 150 });
  });

  test("the catalog has one line a skill with its id and its description on one line, and no body", async () => {
    const library = await opened(
      new MemorySkillSource("repo").add("errors", "How errors\n  are raised.").add("naming", "How names are chosen."),
    );

    expect(library.catalog()).toEqual({
      text: "repo:errors: How errors are raised.\nrepo:naming: How names are chosen.",
      listed: ["repo:errors", "repo:naming"],
      leftOut: 0,
    });

    expect((await opened()).catalog()).toEqual({ text: "", listed: [], leftOut: 0 });
  });

  test("the catalog stops at the limits and counts what it left out", async () => {
    const source = new MemorySkillSource("repo");

    for (const name of ["a", "b", "c", "d"]) source.add(name, `Skill ${name}.`);

    const byCount = new SkillLibrary({ sources: [source], limits: { maxListed: 3 } });

    await byCount.open();

    expect(byCount.catalog()).toMatchObject({ listed: ["repo:a", "repo:b", "repo:c"], leftOut: 1 });

    const line = "repo:a: Skill a.".length;
    const byChars = new SkillLibrary({ sources: [source], limits: { maxListChars: line * 2 + 1 } });

    await byChars.open();

    expect(byChars.catalog()).toEqual({
      text: "repo:a: Skill a.\nrepo:b: Skill b.",
      listed: ["repo:a", "repo:b"],
      leftOut: 2,
    });
  });

  test("reads SKILL.md when no file is named, reads a file of the listing, and asks its source once a file", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.", {
      "references/codes.md": "E1\nE2\n",
    });

    const library = await opened(source);
    const manifest = await library.read("repo:errors");

    expect(manifest.file.path).toBe("SKILL.md");
    expect(manifest.skill.id).toBe("repo:errors");
    expect(manifest.digest).toBe(skillDigest(manifest.bytes));
    expect(await library.readText("repo:errors", "references/codes.md")).toBe("E1\nE2\n");

    await Promise.all([library.read("repo:errors"), library.readText("repo:errors", "references/codes.md")]);

    expect(source.reads).toEqual(["repo:errors/SKILL.md", "repo:errors/references/codes.md"]);
  });

  test("an unknown skill and a file outside the listing are tool errors and reach no source", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.", { "codes.md": "E1\n" });
    const library = await opened(source);

    expect(await failure(library.read("repo:other"))).toEqual(
      new ToolError('no skill has the id "repo:other"; the ids are the ones of the skill list'),
    );

    expect(await failure(library.read("repo:errors", "../naming/SKILL.md"))).toEqual(
      new ToolError('the skill repo:errors has no file "../naming/SKILL.md"; its files are: SKILL.md, codes.md'),
    );

    expect(await failure(library.read("repo:errors", "/etc/passwd"))).toBeInstanceOf(ToolError);
    expect(source.reads).toEqual([]);
  });

  test("a read that fails at its source is a tool error, and the file can be asked again", async () => {
    const source = new MemorySkillSource("org").add("refunds", "Refund rules.");
    const library = await opened(source);

    source.readFailure = "the server answered 503";

    expect(await failure(library.read("org:refunds"))).toEqual(
      new ToolError("the file SKILL.md of the skill org:refunds cannot be read: the server answered 503"),
    );

    source.readFailure = undefined;

    expect((await library.read("org:refunds")).file.path).toBe("SKILL.md");
    expect(library.uses()).toEqual([{ id: "org:refunds", origin: "org", read: true, digest: expect.any(String) }]);
  });

  test("a file with another size or digest than its listing closes the skill for the run", async () => {
    const source = new MemorySkillSource("org")
      .add("refunds", "Refund rules.", { "limits.md": "max 100\n", "notes.md": "old\n" })
      .add("billing", "Billing rules.");

    const library = await opened(source);

    expect(await library.readText("org:refunds", "notes.md")).toBe("old\n");

    source.serve("refunds", "limits.md", "max 999\n");

    const closed = new ToolError(
      "the skill org:refunds failed its check and is closed for this run: limits.md does not have the digest of its listing",
    );

    expect(await failure(library.read("org:refunds", "limits.md"))).toEqual(closed);
    expect(await failure(library.read("org:refunds"))).toEqual(closed);
    expect(await failure(library.read("org:refunds", "notes.md"))).toEqual(closed);
    expect(source.reads).toEqual(["org:refunds/notes.md", "org:refunds/limits.md"]);
    expect((await library.read("org:billing")).file.path).toBe("SKILL.md");

    const sized = new MemorySkillSource("org").add("refunds", "Refund rules.", { "limits.md": "max 100\n" });
    const second = await opened(sized);

    sized.serve("refunds", "limits.md", "max 100000\n");

    expect(await failure(second.read("org:refunds", "limits.md"))).toEqual(
      new ToolError(
        "the skill org:refunds failed its check and is closed for this run: limits.md is 11 bytes and its listing says 8",
      ),
    );
  });

  test("a SKILL.md that no longer has the listed name and description closes the skill, also without a listed digest", async () => {
    const source = new MemorySkillSource("org");

    source.withDigests = false;
    source.add("refunds", "Refund rules.");

    const library = await opened(source);
    const served = '---\nname: "refunds"\ndescription: "Refund rules!"\n---\n\n# refunds\n';

    expect(new TextEncoder().encode(served).byteLength).toBe(library.entries[0]?.files[0]?.size ?? -1);

    source.serve("refunds", "SKILL.md", served);

    expect(await failure(library.read("org:refunds"))).toEqual(
      new ToolError(
        "the skill org:refunds failed its check and is closed for this run: SKILL.md does not have the name and description of its listing",
      ),
    );

    expect(library.uses()).toEqual([
      {
        id: "org:refunds",
        origin: "org",
        read: false,
        closed: "SKILL.md does not have the name and description of its listing",
      },
    ]);
  });

  test("a file that is not UTF-8 text is a tool error for readText and still bytes for read", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.");

    source.addListed({
      path: "logo",
      name: "logo",
      description: "A picture.",
      files: [
        { path: "SKILL.md", size: 3 },
        { path: "logo.bin", size: 2 },
      ],
    });

    const library = await opened(source);
    const bytes = new Uint8Array([0xff, 0xfe]);

    source.read = async () => bytes;

    expect((await library.read("repo:logo", "logo.bin")).bytes).toEqual(bytes);

    expect(await failure(library.readText("repo:logo", "logo.bin"))).toEqual(
      new ToolError("the file logo.bin of the skill repo:logo is not UTF-8 text"),
    );
  });

  test("uses says for every skill whether it was read, with the digest of its SKILL.md when one is known", async () => {
    const listed = new MemorySkillSource("repo")
      .add("errors", "How errors are raised.")
      .add("naming", "How names are chosen.");

    const bare = new MemorySkillSource("org");

    bare.withDigests = false;
    bare.add("refunds", "Refund rules.");

    const library = await opened(listed, bare);
    const naming = await library.read("repo:naming");

    expect(library.uses()).toEqual([
      { id: "org:refunds", origin: "org", read: false },
      { id: "repo:errors", origin: "repo", read: false, digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
      { id: "repo:naming", origin: "repo", read: true, digest: naming.digest },
    ]);

    const refunds = await library.read("org:refunds");

    expect(library.uses()[0]).toEqual({ id: "org:refunds", origin: "org", read: true, digest: refunds.digest });
  });

  test("a description with YAML punctuation and a line break is listed and read as it was written", async () => {
    const library = await opened(new MemorySkillSource("repo").add("rules", "Rules: do this,\nthen that # always"));

    expect(library.catalog().text).toBe("repo:rules: Rules: do this, then that # always");
    expect(await library.readText("repo:rules")).toContain('description: "Rules: do this,\\nthen that # always"\n');
  });

  test("keeps bytes and a listing of its own: what a caller or a source changes later does not reach the run", async () => {
    const source = new MemorySkillSource("org").add("refunds", "Refund rules.", { "limits.md": "max 100\n" });
    const shared = new TextEncoder().encode("max 100\n");
    const listed = (await source.list()).skills[0]?.files ?? [];
    const library = await opened(source);
    const original = source.read.bind(source);

    source.read = async (skill, file) => (file.path === "limits.md" ? shared : original(skill, file));

    const first = await library.read("org:refunds", "limits.md");

    first.bytes.fill(0x21);
    shared.fill(0x3f);

    expect(await library.readText("org:refunds", "limits.md")).toBe("max 100\n");

    (listed as { path: string; size: number }[]).push({ path: "added.md", size: 1 });

    expect(await failure(library.read("org:refunds", "added.md"))).toEqual(
      new ToolError('the skill org:refunds has no file "added.md"; its files are: SKILL.md, limits.md'),
    );
  });

  test("keeps bytes of its own also when a source gives a Buffer, whose slice shares memory", async () => {
    const source = new MemorySkillSource("org").add("refunds", "Refund rules.", { "limits.md": "max 100\n" });
    const shared = Buffer.from("max 100\n");
    const library = await opened(source);
    const original = source.read.bind(source);

    source.read = async (skill, file) => (file.path === "limits.md" ? shared : original(skill, file));

    const first = await library.read("org:refunds", "limits.md");

    first.bytes.fill(0x21);
    shared.fill(0x3f);

    expect(await library.readText("org:refunds", "limits.md")).toBe("max 100\n");
  });

  test("refuses a limit that is not a whole number from 0 up, and takes only the limits of an object", () => {
    expect(() => new SkillLibrary({ sources: [], limits: { maxSkillBytes: Number.NaN } })).toThrow(
      "the skill limit maxSkillBytes is a whole number from 0 up, not NaN",
    );

    expect(() => new SkillLibrary({ sources: [], limits: { maxListed: -1 } })).toThrow(
      "the skill limit maxListed is a whole number from 0 up, not -1",
    );

    const fromJson = JSON.parse('{"maxSkillBytes":null}') as { maxSkillBytes: number };

    expect(() => new SkillLibrary({ sources: [], limits: fromJson })).toThrow(
      "the skill limit maxSkillBytes is a whole number from 0 up, not null",
    );

    expect(new SkillLibrary({ sources: [], limits: { maxFiles: undefined } }).limits.maxFiles).toBe(512);
    expect(new SkillLibrary({ sources: [], limits: { maxListed: 0 } }).limits.maxListed).toBe(0);

    const config = { maxListed: 20, label: "small", strict: true };

    expect(new SkillLibrary({ sources: [], limits: config }).limits).toEqual({ ...SkillLibrary.LIMITS, maxListed: 20 });
  });

  test("a file path with a drive letter is not a path inside the skill", async () => {
    const source = new MemorySkillSource("repo");

    source.addListed({
      path: "drive",
      name: "drive",
      description: "d",
      files: [
        { path: "SKILL.md", size: 1 },
        { path: "C:/shared/notes.md", size: 1 },
      ],
    });

    expect((await opened(source)).skipped).toEqual([
      { origin: "repo", path: "drive", reason: 'the file path "C:/shared/notes.md" is not one the library takes' },
    ]);
  });

  test("is not open until its sources have listed", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.");
    const library = new SkillLibrary({ sources: [source] });
    const opening = library.open();

    expect(() => library.catalog()).toThrow("the skill library is not open yet; call open() first and wait for it");
    expect(await failure(library.open())).toEqual(new Error("the skill library is already open"));

    await opening;

    expect(library.catalog().listed).toEqual(["repo:errors"]);
  });

  test("takes a source with very many skipped skills", async () => {
    const source = new MemorySkillSource("repo").add("errors", "How errors are raised.");

    for (let index = 0; index < 200_000; index += 1)
      source.skipped.push({ origin: "repo", path: `s${index}`, reason: "r" });

    const library = await opened(source);

    expect(library.skipped.length).toBe(200_000);
    expect(library.entries.map((entry) => entry.id)).toEqual(["repo:errors"]);
  });

  test("refuses an origin that is not a short lowercase name and two sources of one origin", () => {
    expect(() => new SkillLibrary({ sources: [new MemorySkillSource("Org:1")] })).toThrow(
      'a skill source\'s origin is lowercase letters, digits and hyphens, not "Org:1"',
    );

    expect(() => new SkillLibrary({ sources: [new MemorySkillSource("org"), new MemorySkillSource("org")] })).toThrow(
      "two skill sources have the origin org",
    );
  });

  test("is opened once, and nothing can be asked before that", async () => {
    const library = new SkillLibrary({ sources: [] });

    expect(() => library.catalog()).toThrow("the skill library is not open yet; call open() first and wait for it");
    expect(() => library.entries).toThrow("the skill library is not open yet; call open() first and wait for it");

    expect(await failure(library.read("repo:errors"))).toEqual(
      new Error("the skill library is not open yet; call open() first and wait for it"),
    );

    await library.open();

    expect(await failure(library.open())).toEqual(new Error("the skill library is already open"));
  });
});
