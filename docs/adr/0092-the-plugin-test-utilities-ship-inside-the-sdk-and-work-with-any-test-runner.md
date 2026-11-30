# The plugin test utilities ship inside the SDK and work with any test runner

A plugin author's test utilities, `createTestEnvironment()` and what comes with it, are the `/testing` entry of the one public SDK: `import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing'`. There is no separate testing package (see "One public plugin SDK, and the plugin runtime stays inside the api"). A plugin already lists the SDK only as a dev dependency and never ships it, so test-only code never reaches production. The entry follows the SDK's package rules: ESM only, Node 24 or newer.

The utilities work with any test runner (Vitest, Jest, `node:test`) and never import one. The test environment hands back plain data, such as a document's tags, the log lines, the jobs started, or the error that refused a call, and the author checks it with their runner's own `expect` or `assert`. There are no custom matchers. The scaffold and the example plugins still use Vitest, like the rest of PaperStack.

Anything heavy the utilities need, such as an in-process database engine for plugin data, is an optional peer dependency, like `drizzle-orm` already is. Only a plugin that needs it adds it as a dev dependency, the scaffold adds it for the author when it does, and a test that needs it but doesn't have it fails with a message naming the package to install. The utilities add nothing to what a plugin ships or runs with.

The utilities have no version of their own: they carry the SDK's version, which is PaperStack's version (see "Public packages are published under @octabyte-io from the release workflow without a token"), and they copy the behaviour of the PaperStack with that same number: its refusals, limits and event shapes. A rule changed in PaperStack reaches the test environment in the same release.

## Considered Options

- **A package of their own** (`@octabyte-io/paperstack-plugin-testing`): breaks "one package a plugin author uses" and gives authors a second version to keep in step with the SDK.
- **Vitest only, with matchers like `toHaveTag`**: shuts out Jest and `node:test` users and ties every Vitest major release to an SDK change, for checks that plain data and the runner's own `expect` already cover.
- **Heavy pieces as normal SDK dependencies**: every plugin, and PaperStack's api, which imports the SDK, would download them even when they never use them.

## Consequences

- No fake clock from a runner: if a test needs to move time forward, for example for a job's retry delay, the test environment has to offer that itself.
- Matchers can be added later on top of the plain data without breaking anything, if authors ask for them.
