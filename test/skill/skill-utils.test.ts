import { describe, expect, test } from "bun:test";
import { skillDigest, skillFrontmatter } from "../../src/index.ts";

describe("skillFrontmatter", () => {
  test("reads the name and the description and ignores every other field", () => {
    const text =
      "---\nname: error-handling\ndescription: >\n  How errors are raised\n  and mapped.\nallowed-tools: Bash\n---\n\n# Body\n";

    expect(skillFrontmatter(text)).toEqual({
      ok: true,
      name: "error-handling",
      description: "How errors are raised and mapped.",
    });
  });

  test("takes a byte order mark, CRLF line ends and a file that ends at the closing line", () => {
    expect(skillFrontmatter("﻿---\r\nname: a\r\ndescription: b\r\n---")).toEqual({
      ok: true,
      name: "a",
      description: "b",
    });
  });

  test("a file without the block gets a reason", () => {
    const reason = "the file does not start with a frontmatter block between --- lines";

    expect(skillFrontmatter("# A skill\n")).toEqual({ ok: false, reason });
    expect(skillFrontmatter("\n---\nname: a\ndescription: b\n---\n")).toEqual({ ok: false, reason });
    expect(skillFrontmatter("---\nname: a\ndescription: b\n")).toEqual({ ok: false, reason });
  });

  test("a block that is not a YAML mapping gets a reason", () => {
    expect(skillFrontmatter("---\n- a\n- b\n---\n")).toEqual({
      ok: false,
      reason: "the frontmatter is not a YAML mapping",
    });

    expect(skillFrontmatter("---\n---\n")).toEqual({ ok: false, reason: "the frontmatter is not a YAML mapping" });

    const broken = skillFrontmatter("---\nname: [a\n---\n");

    expect(broken.ok).toBe(false);
    expect(broken.ok ? "" : broken.reason).toStartWith("the frontmatter is not YAML: ");
  });

  test("a missing, empty or non-text name or description gets a reason", () => {
    expect(skillFrontmatter("---\ndescription: b\n---\n")).toEqual({
      ok: false,
      reason: "the frontmatter has no name",
    });

    expect(skillFrontmatter("---\nname: 12\ndescription: b\n---\n")).toEqual({
      ok: false,
      reason: "the frontmatter has no name",
    });

    expect(skillFrontmatter('---\nname: a\ndescription: "  "\n---\n')).toEqual({
      ok: false,
      reason: "the frontmatter has no description",
    });
  });
});

describe("skillDigest", () => {
  test("is sha256:<hex> of the raw bytes", () => {
    expect(skillDigest(new TextEncoder().encode("abc"))).toBe(
      "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
