# Review instructions

How Kerpeten's reviewer reviews a change to harness-kit, the package `@kerpetensh/harness-kit`. Every rule is one line, so a finding can cite it.

## A library, not Kerpeten

- The kit is a framework for any harness. It holds no name, type, permission, text or default that belongs to Kerpeten or to a review. Report anything a second project could not use as it is.
- A rule about how the kit is used lives in the kit: a type that `tsc` checks, or the doc comment of the decorator or the base class. Report a rule that a user of the package would not get with the package.
- The public surface is the three entry points, `src/index.ts`, `src/ai-sdk/index.ts` and `src/mcp/index.ts`. A change to an exported name, to the options of a decorator or to a method of a base class changes the code of every user: report one that the change does not need.

## Design that explains itself

- A new piece of the public surface can be shown in a few lines of usage: built, used and read back in one place. Report one that cannot.
- Report a new abstract class or hook method whose subclasses only hand over a value. The kit gives a concrete class that the caller builds, passes in and reads back, as `Notebook` is.
- Report a class that is named after a store or a list and holds no data itself.
- Report a new class or exported name that does not say what the thing is.
- Report a second way to do what the kit already does one way: a second way to define a tool, to mark a component, to take a dependency.
- `defineTool` and `defineCapability` are the decorators without a class, for a tool that is only known at runtime: they call `@Tool`, `@Use` and `@Capability` and give the same class. Report a rule that holds for one form and not for the other.
- Report an option, a hook or a parameter that no test and no example uses.
- The tools the kit itself gives a model, the three of a `Notebook`, stay few and fixed.

## Components and the container

- A kit decorator is also the component decorator: it registers its class under a name by itself. Report a design that needs `@Service()` beside a kit decorator, a class registered from outside its decorator, or a component without a name.
- The container's `instances` are for values it cannot build itself. Report an API that takes a component, or a list of components, through them.
- A run component is reached with `@Use` only. Report a change that lets `@Inject` or the container hand one out.
- A run whose permission group misses a permission of one of its tools does not start. Report a change that hides the tool, or starts the run, instead. The one exception is a harness that sets `toolsByGrant: true` itself: its tool is hidden, the run logs it and `admit` gets the gap. Report a change that makes hiding the default or hides a tool without the log.
- The kit gives no capability and no permission that is broader than one job, such as one that lets a tool start any program.
- New code adds no static method: `static` is only for `static readonly` constants. A helper is a private instance method, and pure logic goes to a value object or a `-utils.ts` function.

## Fail loud

- A wrong use of the kit (a class without its decorator, a missing name, a wrong scope, an unregistered component) fails when the application starts, with an error that names the class and says what to do.
- Report code that swallows an error: an empty `catch`, or a `catch` that only returns a default.
- Report code that drops, cuts or skips something without telling the caller.
- Report code that goes on with a default value when its input is broken or missing.

## Project rules

- A change that a user of the package can see has a file under `.changeset/`, and one that breaks code written against the package says `major`.
- `version` in `package.json` and `CHANGELOG.md` are never edited by hand.
- A doc comment, the README and the files under `examples/` say what the code does. Report one that the change made wrong.
- Every text in the code is English: names, messages, tests and doc comments.

## Leave out

- What `bun run check` already refuses: formatting, blank lines, code comments, the file layout, a member without `public`, `protected` or `private`, a `#name`, a read of the environment, a process started outside `ProcessCapability`, an import that crosses the entry points, a package that is no peer dependency, a README that differs from the example.
- `CHANGELOG.md`: it is generated.
- The wording of a changeset or of a doc comment, unless it says something the code does not do.
- A static method that the change did not add.
- A defect that needs unusual syntax in the kit's own source. `scripts/` and `test/arch/` read this repository's code, not input from outside.
- An `enum`: it is allowed.
