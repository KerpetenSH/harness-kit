import { type Client, ProtocolError, SdkError, SdkErrorCode } from "@modelcontextprotocol/client";
import { type Skill, SkillsClient, SkillVerificationError } from "@modelcontextprotocol/client/ext/skills";
import type {
  ListedSkill,
  SkillEntry,
  SkillFile,
  SkillListing,
  SkillSource,
  SkippedSkill,
} from "../skill/types/skill.ts";
import { mcpSkillFile, mcpSkillPath } from "./mcp-utils.ts";

/**
 * The skills an MCP server serves under the Skills extension, as a `SkillSource` whose `origin` is the server's name.
 * `McpServer.skillSource()` builds it; dynamic skills and URIs other than `skill://` are left out in `skipped`.
 */
export class McpSkillSource implements SkillSource {
  public readonly origin: string;
  private readonly skills: SkillsClient;
  private readonly timeoutMs: number;
  private readonly running: () => boolean;
  private readonly entries = new Map<string, Skill>();
  private readonly uris = new Map<string, string>();

  public constructor(origin: string, client: Client, timeoutMs: number, running: () => boolean) {
    this.origin = origin;
    this.skills = new SkillsClient(client, { skipInvalid: true });
    this.timeoutMs = timeoutMs;
    this.running = running;
  }

  /** Lists every page of the server's skills, each request within the server's time limit; a server without the extension has none. */
  public async list(): Promise<SkillListing> {
    if (!this.running())
      throw new Error(`the MCP server ${this.origin} is not running, so its skills cannot be listed`);

    if (!this.skills.supported) return { skills: [], skipped: [] };

    let listing: Awaited<ReturnType<SkillsClient["list"]>>;

    try {
      listing = await this.skills.list({}, { timeout: this.timeoutMs });
    } catch (error) {
      throw new Error(`the MCP server ${this.origin} could not list its skills: ${this.reason(error)}`);
    }

    this.entries.clear();
    this.uris.clear();

    const skills: ListedSkill[] = [];

    const skipped: SkippedSkill[] = listing.invalid.map((entry) =>
      this.skip(
        (entry.uri === undefined ? undefined : mcpSkillPath(entry.uri)) ?? entry.uri ?? `the entry ${entry.index}`,
        `the MCP client refused the entry: ${entry.reason}`,
      ),
    );

    for (const entry of listing.skills) {
      const listed = this.listed(entry);

      if ("reason" in listed) skipped.push(listed);
      else skills.push(listed);
    }

    return { skills, skipped };
  }

  /** Reads one file through the MCP client, which checks it against the listing before the library checks it again. */
  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const named = `the file ${file.path} of the skill ${skill.path}`;
    const stopped = `the MCP server ${this.origin} is not running, so ${named} cannot be read`;

    if (!this.running()) throw new Error(stopped);

    const entry = this.entries.get(skill.path);
    const uri = this.uris.get(`${skill.path}\n${file.path}`);

    if (entry === undefined || uri === undefined) {
      throw new Error(`the MCP server ${this.origin} did not list ${named}; list its skills first`);
    }

    try {
      return (await this.skills.read(entry, uri, { timeout: this.timeoutMs })).bytes;
    } catch (error) {
      if (!this.running()) throw new Error(stopped);

      throw new Error(`the MCP server ${this.origin} could not give ${named}: ${this.reason(error)}`);
    }
  }

  private listed(entry: Skill): ListedSkill | SkippedSkill {
    const path = mcpSkillPath(entry.uri);

    if (path === undefined) {
      return this.skip(entry.uri, `its URI ${entry.uri} is not a skill:// URI that ends in /SKILL.md`);
    }

    if (entry.resources === "dynamic") {
      return this.skip(path, "its resources are dynamic, so its files cannot be checked against the listing");
    }

    if (this.entries.has(path)) return this.skip(path, "another skill of the server has the same path");

    const files: SkillFile[] = [];
    const uris = new Map<string, string>();

    for (const resource of entry.resources) {
      const file = mcpSkillFile(entry.uri, resource.uri);

      if (file === undefined) return this.skip(path, `its file ${resource.uri} is not below the folder of the skill`);

      files.push({ path: file, size: resource.size, digest: resource.digest });
      uris.set(`${path}\n${file}`, resource.uri);
    }

    this.entries.set(path, entry);

    for (const [key, uri] of uris) this.uris.set(key, uri);

    return { path, name: entry.frontmatter.name, description: entry.frontmatter.description, files };
  }

  private skip(path: string, reason: string): SkippedSkill {
    return { origin: this.origin, path, reason };
  }

  private reason(error: unknown): string {
    if (error instanceof SkillVerificationError) return this.mismatch(error);

    if (error instanceof ProtocolError) return `the server answered with the error code ${error.code}`;

    if (!(error instanceof SdkError)) {
      return `the request failed with ${error instanceof Error ? error.name : "a value that is no error"}`;
    }

    if (error.code === SdkErrorCode.RequestTimeout) return `the server did not answer within ${this.timeoutMs} ms`;

    if (error.code === SdkErrorCode.ConnectionClosed || error.code === SdkErrorCode.NotConnected) {
      return "the server is not running";
    }

    if (error.code === SdkErrorCode.InvalidResult) return `the answer of the server is not valid: ${error.message}`;

    return `the MCP client stopped with the error ${error.code}`;
  }

  private mismatch(error: SkillVerificationError): string {
    if (error.reason === "size") return "its size differs from the listing";

    if (error.reason === "digest") return "its digest differs from the listing";

    if (error.reason === "unlisted") return "it is not a file of the listing";

    return error.differences.length === 0
      ? "its frontmatter cannot be read"
      : `its frontmatter differs from the listing (${error.differences.join("; ")})`;
  }
}
