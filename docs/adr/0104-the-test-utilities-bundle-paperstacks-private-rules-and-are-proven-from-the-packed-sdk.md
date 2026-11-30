# The test utilities bundle PaperStack's private rules and are proven from the packed SDK

The test environment takes its rules from PaperStack's own sources (see "The test environment is a PaperStack kept in memory, answering behind the api-client's fetch" and "Plugin data in tests runs on PGlite, with the production rules"). Some of these sources are private: the `@paperstack/search-words` package, the shared table check, guard and migration reader, the api's error codes and limits, and the public OpenAPI file. The SDK's `/testing` build bundles that private code into the SDK's `dist` and copies the data files in beside it. There is still one source for each rule and nothing new is published. The published SDK never names a private `@paperstack/*` package.

The workspace can't show whether that worked, because there every private package is close at hand. So the release workflow, after the production build, runs a check of its own that uses the SDK exactly as an author gets it. The check can also run on a laptop:

- The SDK and the api client are packed as they will be published and installed into an empty folder with only Node 24, plus `@electric-sql/pglite`, `drizzle-orm` and `pg` (which `ctx.db` is built on) from npm.
- A tiny plugin with one migration runs its tests there under Vitest, Jest and `node:test`, the three runners ADR 0092 ("The plugin test utilities ship inside the SDK and work with any test runner") names. The tests show that the environment starts, plugin data works and a refusal comes back.
- A second folder is installed without PGlite. There, the plugin's tests must fail with the message naming the package to install.
- The check fails if the packed SDK names any `@paperstack/*` package.

The check is not part of `pnpm check`: it downloads from npm and takes tens of seconds, like the api client's packed check in `pnpm smoke`. Bun and Deno are not checked, because the SDK promises only Node 24 or newer.

What `pnpm check` proves for the utilities:

- The SDK's own tests cover only what the test environment adds on its own:
  - `settle()` order;
  - retries without the waits, and `GiveUp` and `ItemFailed` stopping at once;
  - the lists (`ps.calls`, `ps.log`, `ps.failedEvents`, `ps.jobRuns()`);
  - the checks behind `pressCommand` and `plugin.call`;
  - settings checked against the manifest;
  - the `501 not_supported_in_test_environment` failure;
  - `ps.close()`, and a forgotten close never hangs the run;
  - type tests for the public `/testing` types.
- PaperStack's own rules (refusals, limits, events) are left to the shared checks (see "One shared set of checks keeps the test environment true to the real PaperStack"), so each rule has one test that owns it.
- auto-tag and Hello, moved onto the utilities, use them as real authors do.
- A test checks that the SDK's other entries (`.`, `/data`, `/manifest`) never import `/testing` files or PGlite, because the api imports the SDK and the fake must never load into the real server.

## Considered Options

- **Generated copies committed into the SDK** (like the api client's `.gen.ts` files, kept current by a `--check`): a second copy of each rule to keep in step, for no gain over bundling one source.
- **Publishing the private pieces as public packages**: more packages for authors to install and for PaperStack to keep stable, just to give the test environment its rules.
- **Running the packed check in `pnpm check`**: it needs npm and is slow; the workspace tests already catch almost everything on every run.
- **Checking only Vitest**: Jest and `node:test` are promised, and Jest needs its experimental flag for packages that are ESM only, so a promise that is never checked would quietly break.

## Consequences

- The SDK's `/testing` entry needs a bundling build, while its other entries keep the plain `tsc` build. The one exception is the main entry's field value rules (`valueRules`, `yesNoRule`, `chosenOptionRule`), passed on unchanged from the document rules package so a plugin checks a value as the api does: their one file is bundled the same way, its types written out in the SDK, and the packed check loads them from the tarball.
- `docs/security-checks.md` gains no lines. The test environment copies refusals the real api already proves, and it catches mistakes rather than a plugin that cheats, so it protects nothing on its own.
- The coding standards gain two rules:
  - api: a change to a rule a plugin can hit updates the test environment and its shared check in the same commit, and a new public operation or event needs an answer from the test environment;
  - packages: the SDK's `/testing` entry imports no test runner and gives back plain data.
- The `/testing` types get no check for breaking changes of their own. They follow whatever the SDK as a whole gets later.
