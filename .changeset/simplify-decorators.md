---
"@kerpetensh/harness-kit": major
---

Simplify decorators and base classes: remove `@Context` / `ContextBase` (replaced by `DataFence`), `CapabilityBase`, `@OnFlowStart` / `FlowHooks` (replaced by `@OnStart()`), `@RunValue` (replaced by `runKey<T>` + `@Use`), `@RunService` (replaced by `@Service({ scope: Scope.PROTOTYPE })`), `@FlowStep` / `FlowStepBase` (replaced by `@Service()` + `StepContext` and `flow()`), and `@CLI` / `CliBase` (replaced by `createCli`); add auto-derived component names, optional derived `@Harness` permissions with `output`/`finalizeRequest` in spec, `@Workflow.define()`, `HarnessApplication` `entries` auto-discovery, and typed `override()`.

`@OnStart()` is no drop-in for `@OnFlowStart`: it runs once, when the run first builds the component, which is when the first step or tool that takes it is made ready, and no longer before the first step of every workflow that reaches it. Work that must happen before the first step belongs in a step of its own.
