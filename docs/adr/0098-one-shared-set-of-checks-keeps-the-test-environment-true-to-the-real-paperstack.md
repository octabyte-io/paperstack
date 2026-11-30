# One shared set of checks keeps the test environment true to the real PaperStack

The test environment is a fake written for tests (see "The test environment is a PaperStack kept in memory, answering behind the api-client's fetch"), so it can drift from the real api and worker. To stop that, PaperStack keeps one shared set of checks, written once and run twice: against the test environment, and against a real api. Each check sends the same requests through the real api-client and expects the same status, `code` and answer shape both times. The real side runs in the api's own tests, on the real stack they already start in Docker. The test environment's side runs in the SDK's own tests, with only Node. Both run in `pnpm check`, so a failure on either side blocks the release. The checks are private to the repo and never published: authors only get the test environment.

The checks cover:

- **every rule the fake copies exactly**: scopes, hidden documents, not found and name taken, limits, input checks, and which events reach a plugin;
- **one normal "it works" case per public operation**, with every answer from the test environment checked against the answer shape in the public OpenAPI file. Whole answers aren't compared, since ids and times always differ;
- **the plugin runtime's rules authors depend on**, using a tiny test-only plugin run both in the test environment and on the api's real plugin stack: which events a plugin hears (never its own changes), the order of `onInstall`, `onEnable` and `onDisable`, a job's retries and failed items, and settings and secrets. The runtime stays private in the api, so the test environment copies these rules, with their numbers taken from the one shared place for limits.

A separate check, like the api-client's completeness check, fails `pnpm check` when the public OpenAPI file has an operation or event the test environment doesn't answer. Refusing a person-only call with `not_for_plugins` counts as an answer.

Each thing the test environment keeps simple on purpose (placeholder previews, no text extraction, search order, rate limits only when asked for, no email or webhooks) is marked in the shared checks as "differs on purpose", with the reason, and runs only against the real api. The author docs for the test environment give the same list, so authors don't write tests that depend on it.

If a call the test environment can't answer still gets through, it fails loudly: a `501` problem with the code `not_supported_in_test_environment`, naming the call and asking the author to report it. It never gives an empty or made-up answer. A test can't plug in its own answers for calls, because those would let tests lie about PaperStack. This can be added later if authors ask for it.

## Considered Options

- **Only the completeness check, no shared checks**: catches a missing call, but not a rule or answer shape that has changed.
- **Shared checks for single API calls only**: the event, hook and job rules are copied by hand from the private runtime, and those are the copies most likely to drift.
- **Comparing whole answers from both sides**: breaks on every id and time stamp; checking against the OpenAPI answer shape catches the drift that matters.
- **An empty or made-up answer for an unsupported call, or a way for tests to plug in their own**: a broken plugin could pass its tests.
