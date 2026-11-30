# The test environment is a PaperStack kept in memory, answering behind the api-client's fetch

`createTestEnvironment()` stands on a fake PaperStack kept in memory and written for tests. It is not the real api and worker. Running the real ones would need PostgreSQL with its logins, Redis for the queues, file storage and sharp, and would mean publishing the api's private code (see "One public plugin SDK, and the plugin runtime stays inside the api"), against the rules that a plugin's `pnpm test` needs only Node and stays fast.

The fake answers at the network level. The plugin's `ctx.api` is the real api-client `PaperStack`, given a `fetch` that sends each request to the fake instead of a server. The fake answers with the same JSON, page cursors and problem bodies the real api sends. So the plugin runs the same client code as in production, and a refusal reaches it as a real `PaperStackError`.

It answers every call a plugin token may make: the whole public API. The calls about a person are refused with `403 not_for_plugins`, as the real api refuses them. For these rules it gives the same status, the same `code` and the same problem shape as the real api. Only the wording of `detail` may differ.

- **Scopes**: a call the plugin's approved scopes don't allow is refused with `403 insufficient_scope`.
- **Limited documents**: a document the plugin may not see is `404 document_not_found`, and it never shows up in lists, search or events.
- **Not found and name taken**: for example `tag_not_found` and `tag_name_taken`.
- **Limits**: for example 50 tags on a document (`too_many_tags`), plus the real default and largest page sizes and cursors.
- **Input checks**: input the public OpenAPI file refuses gets `validation_failed`.
- **Events**: each change publishes the same event, with the same content. The plugin hears it only while it is on, only when its scopes let it see it, and never when the plugin itself caused it.

Some things are kept simple, because copying them would bring heavy parts and slow every test:

- previews and thumbnails are a fixed placeholder image;
- text inside files is never extracted, so a test sets a document's text itself;
- search understands the same search words, but its order may differ from the real ranking;
- rate limits, the brake and timings never happen unless a test asks for one;
- email and webhooks are never sent, and audit entries are kept simply, if at all.

Wherever a shared source exists, the fake takes its rules from the same source as the real api rather than a second hand-written copy:

- the public OpenAPI file, for input checks and answer shapes;
- the api's list of error codes;
- the SDK's scopes;
- one shared place for page sizes and limits;
- the shared search-words package.

That way a rule changed in PaperStack reaches the fake in the same release (see "The plugin test utilities ship inside the SDK and work with any test runner"). Plugin data (`ctx.db`) is a separate question, decided on its own.

## Considered Options

- **The real api code run inside the test, with PGlite for PostgreSQL and something fake for Redis**: very faithful, but it publishes the private api and takes seconds to start every test file. It also brings heavy native parts, and nothing reliable stands in for BullMQ's Redis.
- **A real PaperStack running locally**: needs Docker or installed servers, which breaks "only Node".
- **A look-alike object swapped in for `ctx.api`** (like auto-tag's old stand-in): skips the client's own paging and error parsing, so a plugin that uses the client wrongly could pass its tests.
- **Only the most-used calls at first**: authors would hit "not supported" on their first day, and the full list is already fixed by the public OpenAPI file.
