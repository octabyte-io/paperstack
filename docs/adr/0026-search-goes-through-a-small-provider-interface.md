# Search goes through a small provider interface

The api searches through a `SearchProvider` interface, so another engine (OpenSearch, Elasticsearch) can be added later without touching the code that searches. The only provider for now is PostgreSQL. The interface has one method:

- `search({ organizationId, words, cursor?, limit })` returns `{ items: { documentId }[], nextCursor }`, best matches first. Only the ids come back; the api loads the documents itself (`getMany`), so every engine can answer and the answer has the same `{ items, nextCursor }` shape as other lists (ADR 0006). A result is an object, not a bare id, so it can carry an optional `snippet`: present only when the file text matched, a list of quotes, each its `{ text, match }` parts plus `cutBefore` and `cutAfter` saying whether text was left out around it (an empty list when the text matched only past the part that is quoted), rather than HTML, so the web marks the matched words itself and nothing from an engine is inserted as HTML. The input is one object, so the `key:value` parts and the clickable filters arrive as new fields and existing callers do not change: the `key:value` parts add `conditions` and `asked`, the search as asked (the words typed and the time zone), which the cursor is tied to (ADR 0029).

The rules every provider follows:

- It only ever returns documents of the given organization that are in use, never ones in the trash. Pages are not shortened by filtering afterwards.
- The cursor is an opaque string that only the provider makes and reads (PostgreSQL: rank, created date and id, plus a fingerprint of the search as asked). A broken cursor, or one made for a different search, throws `SearchCursorInvalidError`, which the api answers with a 400.
- The provider is reached through one injection token, `SEARCH`, as storage is through `STORAGE`; tests swap in a fake through it.

The code lives in an api module (`apps/api/src/search/`), not a package like `@paperstack/storage` (ADR 0007): the PostgreSQL provider queries the api's own tables through its Drizzle schema, so a package would depend on the api.

## Considered Options

- **The provider returns whole document rows**: an outside engine would need a copy of every document's details, kept up to date.
- **"This document changed / was removed" calls now**, called from upload, edit, new version, restore, trash and delete-forever: PostgreSQL reads its own tables and would ignore them, so they could not be tested and would quietly be forgotten in new code. Left out, as ADR 0007 left out `exists` and `getSignedUrl`.
- **A `SEARCH_PROVIDER` setting now**: a setting with one allowed value is only noise in the install notes.
- **`prepare()` and `isReady()` like storage**: PostgreSQL search is the same database the api already checks at boot and in `/api/ready`.

## Consequences

- An outside engine must add a change feed (calls or events from every place that changes a document's name, title, description, text or trash state) on every provider, plus its own health checks.
- When a second engine arrives, a `SEARCH_PROVIDER` setting picks one engine per install, following ADR 0009.
- If an outside provider needs its own package, the interface moves into one then.
- The `key:value` words arrive as `conditions` beside `words`, already resolved to ids (see the ADR on search words being read by the api into plain conditions).
