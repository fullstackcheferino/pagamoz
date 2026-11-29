# Project Conventions

Keep the codebase simple, consistent, easy to understand, and easy to change.

## Principles

- **Keep it simple.** Prefer straightforward, boring solutions over clever abstractions, unnecessary layers, or patterns added for their own sake.

- **Prefer one clear way of doing things.** Reuse established patterns instead of introducing multiple approaches to the same problem.

- **Prefer deep, meaningful modules.** Organize code around domain capabilities and real system boundaries. Expose a small interface and hide implementation complexity behind it.

- **Earn abstractions.** Start plainly. A little duplication is better than extracting the wrong abstraction too early.

- **Make invalid states hard to represent.** Use types, validation, and well-designed APIs so invalid data is rejected at boundaries and difficult to create internally.

- **Errors are part of the design.** Think about what can fail and how callers should understand those failures, not only the happy path.

## Structure

- **Organize by capability, not by technical kind.** Code that changes together should usually live together.

- **Cut an app by product area, then by capability.** Each product area has a folder holding its capabilities (`billing/invoices/`, `billing/payments/`). Next to the product areas, `shared/` holds the capabilities several of them use, `app/` is the composition root and nothing else, and `test-support/` holds only cross-cutting fixtures and the test app layer.

- **Split each capability into `core/` and `presentation/`.** `core/` holds models, services and their implementations. It never imports the UI framework or `presentation/`, so another front end or a server could reuse it unchanged. `presentation/` holds views, presenters, components, hooks and styles. A capability has only the halves it needs.

- **Keep `core/` flat; give `presentation/` `components/` and `hooks/` folders.** In `core/`, a service, its live implementation, its fake, its contract and its tests sit side by side by name. In `presentation/`, a view, its presenter and its stylesheet sit at the top, and the roles that come in numbers get a folder each. Stylesheets that belong to no single view, with their fonts and other assets, go in a `styles/` folder. When a folder gets crowded, split it by sub-part, never by role.

- **Prefer cohesive modules over tiny pieces.** Split code when there is a meaningful boundary, not simply to make files or functions smaller.

- **Keep infrastructure and side effects at the edges.** Databases, HTTP, filesystems, frameworks, third-party services, and other I/O should sit behind clear boundaries rather than spreading through application logic.

- **Accept dependencies from the outside.** Code should describe what it needs instead of constructing infrastructure internally.

- **Give every file one obvious home.** Each folder answers one question: composition, a product area, a capability, its core or its presentation, shared, or test support. When a file seems to fit two places, fix the structure rather than the file.

- **Point dependencies one way.** `app/` depends on the product areas, and they depend on `shared/`. `shared/` never imports a product area, and two capabilities never import each other both ways. An exception is written down where it is made and in an ADR.

- **Put the application together in one place.** A single composition root chooses and wires implementations; the app, a development example, and tests differ only in what they pass in.

- **Keep an implementation next to its interface.** A service sits beside its live implementation, its fake, and the contract suite they both pass.

- **Export only what other modules use, and import from the file that owns it.** Keep module surfaces small, and avoid `index` barrel files.

- **Import local code through `@/`, never by a relative path.** `@/` is an app's `src/`, so every import names the product area, capability and half it reaches, even from the same folder (`@/billing/invoices/core/invoice.model`), and the boundary rules can see it. Stylesheet imports come first, in cascade order, then a blank line, packages, a blank line, and `@/` imports. CSS `url()` stays relative.

## Naming

- **Name files in kebab-case, ending in exactly one role.** Every source file is `name.role.ext`, and a dot comes only before the role. A file says what it is wherever it appears, so the role stays even inside a folder for that role (`components/item-row.component.tsx`). Config files keep the names their tools expect (`vite.config.ts`).

| Role | What it is |
| --- | --- |
| `.model.ts` | A domain thing or set of rules: its Effect Schema, its type and its pure functions. The schema is the model, so there are no separate schema files. |
| `.service.ts` | A capability's interface and its typed errors. The read models it returns sit in a `.model.ts` beside it, so components can use them without importing the service. |
| `.live.ts` | The real implementation of a service. |
| `.fake.ts` | An in-memory stand-in for a service, for tests and the development example. |
| `.contract.ts` | The test suite every implementation of a service passes. |
| `.view.tsx` | A whole screen. The only UI that talks to services. |
| `.presenter.ts` | A view's pure display decisions and copy. |
| `.component.tsx` | Renders from props and holds only interaction state. |
| `.hook.ts` / `.hook.tsx` | A UI framework hook. |
| `.style.css` | A stylesheet. |
| `.layer.ts` | Effect wiring. |
| `.main.tsx` | An entry point. |
| `.fixture.ts` | Sample data for tests and the development example. |
| `.test.ts` | Tests, named after the capability or file they test: `invoices.test.ts`, `dates.presenter.test.ts`. |

- **Use one name per concept.** A file, its type, and its exports share one name, as in `clock.service.ts` → `Clock`, `liveClock` and `fakeClock`, `invoices.view.tsx` → `InvoicesView`, or `ask.hook.tsx` → `useAsk`, so the same thing is never called two different things.

- **Name apps after their job.** `apps/web` for the web app and, say, `apps/sync` for a sync service. Not by tier, like `frontend` or `backend`.

- **Start function names with a verb.** Values, types, and constants are nouns. Keep the vocabulary small and predictable: `make`, `from…`, `get…`, `find…`, `count…`, `parse`/`read`, `format…`/`describe…`, and `is`/`has` for questions.

- **Import modules of functions as namespaces.** Write `import * as Item from "./item"` and call `Item.finish(…)`, so names inside a module don't repeat it. Import classes, services, and other single-purpose exports by name.

## Effect

Use Effect for application work where typed failures, dependencies, resources, concurrency, or composition provide real value. Keep simple pure logic as plain TypeScript.

- **Build effects; run them at the edges.** Compose Effects throughout the application and execute them only at entry points such as handlers, jobs, application startup, and tests.

- **Model expected failures explicitly.** Expected errors should be typed and meaningful. Preserve useful context and the original cause when wrapping failures. Unexpected failures are defects.

- **Return a Result from pure checks that can fail.** Use an Effect when code needs services or touches the outside world, a `Result` when a pure, synchronous function can fail, and a plain value otherwise.

- **Let callers decide failure policy.** A lower-level operation reports what failed; the caller decides whether to recover, retry, translate, or present the error.

- **Model external capabilities as services.** Repositories, API clients, clocks, mailers, and similar dependencies should have small interfaces with implementations provided through layers.

- **Validate untrusted data at the boundary.** Prefer Effect Schema for requests, external responses, configuration, and other data entering the system. Once validated, work with trusted types internally.

- **Use Effect for infrastructure concerns it already solves well.** Prefer its facilities for configuration, resource management, retries, timeouts, concurrency, logging, and testing instead of rebuilding them independently.

- **Keep Effect code simple.** Prefer familiar idioms such as `Effect.fn`, `Effect.gen`, and `yield*`. Don't introduce Effect abstractions merely because they exist.

- **Run Effects in the UI only through the shared runtime hooks.** Views run changes with `useRun` and reads with `useRead`, against the runtime the shell provides. Nothing else in the UI runs an Effect.

## UI

- **Separate UI from behaviour.** Views render state and capture user intent; fetching, side effects, and application behaviour live behind clear interfaces.

- **Make views work with simple example data.** A view should be easy to render, develop, and test with local or fake state without requiring real APIs, databases, authentication, or other infrastructure.

- **Views decide, presenters prepare, components render.** Only views talk to application services. Presenters turn domain data into words and display decisions, as pure functions tested without the UI framework. Components take plain props and hold only interaction state, such as a drag, focus, or an open panel.

- **Keep the same shape at every level.** Every `presentation/` folder, shared UI included, has the same layout: views, presenters and styles at the top, then `components/` and `hooks/`, and `styles/` for stylesheets no single view owns. That way a screen reads like a small app.

## Testing

- **Test behaviour through real interfaces.** Prefer integration-style tests that exercise public APIs and verify outcomes callers actually care about.

- **Test what, not how.** Avoid coupling tests to private methods, internal state, call counts, or implementation structure. Tests should generally survive refactors that preserve behaviour.

- **Don't mock your own internals.** Prefer real application modules with simple fake or in-memory implementations of genuine external boundaries.

- **Test a capability through its service, on the real composition root.** Build the app's own layer with fakes for the genuine external boundaries, such as the clock and storage, and drive the service as a caller would.

- **Run one contract suite against every implementation.** The contract sits beside the service. The real implementation and its fake pass the same tests, so the fake can be trusted.

- **Test presenters as plain functions.** Display decisions and copy are checked without rendering anything.

- **Test one behaviour at a time.** Use as many assertions as needed to describe that behaviour clearly.

- **Keep expected values independent.** Don't reproduce the implementation inside the test just to calculate the expected result.

## Code

- **Use meaningful names.** Name things after the domain concept or behaviour they represent. Avoid vague names such as `manager`, `helper`, `utils`, or `data` when a precise name exists.

- **Keep type safety intact.** Avoid `any` and unnecessary type assertions. Treat uncertain values as `unknown` and narrow or validate them.

- **Prefer immutable data by default.** Mutate when it genuinely makes the solution clearer or is required.

- **Comments explain why.** Prefer code that explains what it does; comments should capture reasoning, constraints, and non-obvious decisions.

- **Add dependencies deliberately.** Prefer existing capabilities or simple code when sufficient. Add a dependency when it provides meaningful value.

## Preferred Defaults

- **Use TypeScript in strict mode.** Prefer strong type-checking and useful checks such as `noUncheckedIndexedAccess`.

- **Use pnpm.** Use a single lockfile and pnpm workspaces for monorepos.

- **Prefer a monorepo for related applications.** Keep independently deployable applications under `apps/` and shared code under `packages/`.

- **Keep deployable apps self-contained.** Each app owns its entry point, runtime configuration, and deployment or container setup so it can be built, run, and deployed independently.

- **Don't create shared packages prematurely.** Keep code close to the app that owns it. Move it into `packages/` when there is a real shared capability or second consumer.

- **Keep shared contracts explicit.** When applications exchange the same data, define and validate that contract in one shared place.

- **Use Biome for formatting and linting.** Prefer one tool and one configuration over overlapping formatters and linters.

- **Use consistent scripts.** Prefer the same commands across projects: `dev`, `test`, `typecheck`, `lint`, `format`, and `build` where applicable.

- **Keep configuration explicit.** Document required environment variables, keep secrets out of source control, and validate configuration at startup.

## Workflow

- **Follow existing patterns.** Understand how the surrounding code solves similar problems before introducing a new approach.

- **Automate mechanical rules.** Formatting, linting, type-checking, and tests should be enforced by tooling rather than memory. Write boundary rules against roles and folders (`components can't import *.service`, `core/ can't import presentation/`) rather than file paths, so renames don't break them.

- **Keep changes focused.** Solve the requested problem without unrelated refactoring unless it is necessary.

- **Done means the relevant checks pass.** Type-checking, linting, tests, formatting, and builds should succeed where applicable.

- **Write conventional commits.** Use `type(scope): summary`, imperative and lower case, with no trailing full stop. Prefer `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, or `build`. Scope is optional. Mark breaking changes with `!` and a `BREAKING CHANGE:` footer.
