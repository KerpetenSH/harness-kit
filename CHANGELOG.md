# @kerpetensh/harness-kit

## 0.3.0

### Minor Changes

- 5767e31: `HarnessPool` runs one piece of work, such as a harness call, over a list of jobs: at most `parallel` at a time, one shared deadline, a result for every job in their order and the usage of all jobs summed. A job that throws or starts too late gets a result of its own while the others go on; a stop probe, such as a provider that refuses every further request, skips the jobs left, and a run component that cannot be built stops the pool with the build's error.

## 0.2.0

### Minor Changes

- c3fbb68: `collect` and `stream` of `ProcessCapability` take an optional `input`, which the started program reads from its standard input. A long text can so reach a program without being one of its arguments.
