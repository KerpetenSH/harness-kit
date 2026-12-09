---
"@kerpetensh/harness-kit": major
---

Simplify decorators and base classes: remove `@Context` / `ContextBase` (replaced by `DataFence`), `CapabilityBase`, `@OnFlowStart` / `FlowHooks` (replaced by `@OnStart()`), `@RunValue` (replaced by `runKey<T>` + `@Use`), `@RunService` (replaced by `@Service({ scope: Scope.PROTOTYPE })`), `@FlowStep` / `FlowStepBase` (replaced by `@Service()` + `StepContext` and `flow()`), and `@CLI` / `CliBase` (replaced by `createCli`); add auto-derived component names, optional derived `@Harness` permissions with `output`/`finalizeRequest` in spec, `@Workflow.define()`, `HarnessApplication` `entries` auto-discovery, and typed `override()`.
