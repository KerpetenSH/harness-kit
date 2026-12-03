import { errorMessage } from "../harness-kit-utils.ts";
import type { SkillFrontmatter } from "./types/skill.ts";

const FRONTMATTER = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

const BYTE_ORDER_MARK = "﻿";

function field(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];

  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * Reads the YAML frontmatter of a `SKILL.md` in the Agent Skills format: the block between two `---` lines at the top
 * of the file, with a `name` and a `description`. Every other field of the frontmatter is ignored. A file without
 * that block, with a block that is not a YAML mapping, or without one of the two fields gets a reason.
 */
export function skillFrontmatter(text: string): SkillFrontmatter {
  const body = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  const block = FRONTMATTER.exec(body);

  if (block === null)
    return { ok: false, reason: "the file does not start with a frontmatter block between --- lines" };

  let data: unknown;

  try {
    data = Bun.YAML.parse(block[1] ?? "");
  } catch (error) {
    return { ok: false, reason: `the frontmatter is not YAML: ${errorMessage(error)}` };
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, reason: "the frontmatter is not a YAML mapping" };
  }

  const name = field(data as Record<string, unknown>, "name");
  const description = field(data as Record<string, unknown>, "description");

  if (name === undefined) return { ok: false, reason: "the frontmatter has no name" };
  if (description === undefined) return { ok: false, reason: "the frontmatter has no description" };

  return { ok: true, name, description };
}

/** The digest of a skill file as a listing gives it: `sha256:<hex>` of the raw bytes. */
export function skillDigest(bytes: Uint8Array): string {
  return `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`;
}
