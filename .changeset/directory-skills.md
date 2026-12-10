---
"@kerpetensh/harness-kit": minor
---

Add `DirectorySkillSource`, a skill source over a folder on disk: every folder directly in it that holds a `SKILL.md` is one skill. It lists and reads regular files inside the folder only, follows no link in it, refuses a path that leaves it, and its messages name paths inside the folder only.
