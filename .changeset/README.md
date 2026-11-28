# Changesets

A file in this folder says that the next version of `@kerpetensh/harness-kit` carries a change. `RELEASING.md` tells how these files become a version on npm.

A pull request that changes what a user of the package gets adds one file here, with any name that ends in `.md`:

```md
---
"@kerpetensh/harness-kit": minor
---

`@Capability` takes a `scope` and builds a capability once per run.
```

- `patch` for a fix, `minor` for something new or a changed behaviour, `major` for a change that breaks code written against the package today.
- The text goes into `CHANGELOG.md` as it is. Write it for a user: what is new or different, in one or two sentences.
- A pull request that changes only tests, documents or the build needs no file.

`bun run changeset` asks the same questions in the terminal and writes the file.
