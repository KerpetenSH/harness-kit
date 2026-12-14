/**
 * The skills of a fake MCP server, for tests, by mode: `skills-paged` lists over two pages, `skills-odd` adds skills
 * the source leaves out, `skills-tampered` serves files that differ from the listing. A mode not `skills…` has none.
 */
export class FakeSkillCatalog {
  public static readonly EXTENSION = "io.modelcontextprotocol/skills";

  private readonly mode: string;
  private readonly entries: unknown[] = [];
  private readonly files = new Map<string, string>();
  private readonly encoder = new TextEncoder();

  public constructor(mode: string) {
    this.mode = mode;

    if (mode.startsWith("skills")) this.fill();
  }

  /** Whether the server declares the skills extension. */
  public get declared(): boolean {
    return this.mode.startsWith("skills");
  }

  /** One page of `skills/list`, or `undefined` for a cursor the server never gave. */
  public page(cursor: unknown): unknown {
    const cache = { ttlMs: 0, cacheScope: "private" };

    if (this.mode !== "skills-paged") return cursor === undefined ? { skills: this.entries, ...cache } : undefined;

    if (cursor === undefined) return { skills: this.entries.slice(0, 1), nextCursor: "rest", ...cache };

    return cursor === "rest" ? { skills: this.entries.slice(1), ...cache } : undefined;
  }

  /** The result of `resources/read` for `uri`, or `undefined` when the server has no such file. */
  public read(uri: string): unknown {
    const text = this.files.get(uri);

    if (text === undefined) return undefined;

    const given = uri === "skill://hollow/SKILL.md" ? "skill://elsewhere/SKILL.md" : uri;

    return { contents: [{ uri: given, mimeType: "text/markdown", text }] };
  }

  private fill(): void {
    this.add("skill://git-workflow", "git-workflow", "Commits in small steps.", {
      "references/Q%26A.md": "Ask before a force push.\n",
    });

    if (this.mode === "skills-odd") {
      this.entries.push({
        uri: "skill://live/SKILL.md",
        frontmatter: { name: "live", description: "Changes while it is read." },
        resources: "dynamic",
      });

      this.add("skill://broken", "other", "Has the name of another folder.");
      this.add("file:///skills/local", "local", "Lives under another scheme.");
      this.add("https://user:pass-marker-6e4c@host/signed", "signed", "Has user info in its URI.");

      const signed = "https://host/x/SKILL.md?sig=sig-marker-5b2e";
      const text = this.manifest("x", "Has a signed URI.");

      this.entries.push({
        uri: signed,
        frontmatter: { name: "x", description: "Has a signed URI." },
        resources: [{ uri: signed, ...this.measure(text) }],
      });

      return;
    }

    if (this.mode === "skills-tampered") {
      this.add("skill://sized", "sized", "Lists a wrong size.", {}, { size: 1 });
      this.add("skill://digested", "digested", "Lists a wrong digest for a file.", { "extra.md": "Extra.\n" });

      this.add(
        "skill://renamed",
        "renamed",
        "Listed description.",
        {},
        {
          served: this.manifest("renamed", "Changed description secret-marker-3d9f."),
        },
      );

      this.add("skill://hollow", "hollow", "Answers a read with another file.");

      return;
    }

    this.add("skill://release/notes", "notes", "Writes release notes.");
  }

  private add(
    root: string,
    name: string,
    description: string,
    extra: Record<string, string> = {},
    change: { size?: number; served?: string } = {},
  ): void {
    const manifest = `${root}/SKILL.md`;
    const served = change.served ?? this.manifest(name, description);

    this.files.set(manifest, served);

    const resources = [
      { uri: manifest, ...this.measure(served), ...(change.size === undefined ? {} : { size: change.size }) },
    ];

    for (const [path, text] of Object.entries(extra)) {
      const uri = `${root}/${path}`;

      this.files.set(uri, text);

      const measured = this.measure(text);

      resources.push({ uri, ...measured, ...(name === "digested" ? { digest: this.measure("other").digest } : {}) });
    }

    this.entries.push({ uri: manifest, frontmatter: { name, description }, resources });
  }

  private manifest(name: string, description: string): string {
    return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
  }

  private measure(text: string): { size: number; digest: string } {
    const bytes = this.encoder.encode(text);

    return { size: bytes.byteLength, digest: `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}` };
  }
}
