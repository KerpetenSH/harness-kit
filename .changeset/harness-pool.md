---
"@kerpetensh/harness-kit": minor
---

`HarnessPool` runs one piece of work, such as a harness call, over a list of jobs: at most `parallel` at a time, one shared deadline, a result for every job in their order and the usage of all jobs summed. A job that throws or starts too late gets a result of its own while the others go on; a stop probe, such as a provider that refuses every further request, skips the jobs left, and a run component that cannot be built stops the pool with the build's error.
