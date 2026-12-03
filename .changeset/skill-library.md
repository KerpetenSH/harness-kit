---
"@kerpetensh/harness-kit": minor
---

The kit reads skills in the Agent Skills format (`SKILL.md`). A program writes a `SkillSource` for each place its skills come from, builds a `SkillLibrary` over them, puts the library's list into the model's context and reads files through it from a tool of its own.

```ts
const library = new SkillLibrary({ sources: [repoSkills, orgSkills] });

await library.open();

const { text, leftOut } = library.catalog();
const body = await library.readText("repo:error-handling");
const codes = await library.readText("repo:error-handling", "references/codes.md");
```

A source lists its skills once and reads one whole file at a time. The library gives every skill the id `<origin>:<path>`, keeps what it read for the run, checks every file against the size and digest of its listing and closes a skill whose file fails. `skillFrontmatter` reads the name and description of a `SKILL.md`, and `skillDigest` gives the digest of a file. Nothing in a skill is run.
