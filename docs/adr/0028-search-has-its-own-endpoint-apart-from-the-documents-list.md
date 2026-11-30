# Search has its own endpoint, apart from the documents list

Search is `GET /api/v1/search?q=<search words>`, a separate endpoint from the documents list, needing the same `documents.view` action (ADR 0013). `q` is the search words exactly as typed; the api splits them into words, so the later `key:value` words arrive inside the same `q`, and later clickable filters as their own parameters beside it. The answer is a list like every other (ADR 0006): `{ items, nextCursor }`, `?limit=` (default 50, at most 100), no total. Each item is the same document item the documents list answers with, best matches first; nothing else is added yet (no score, no highlight positions: the web marks the matching words in names itself), and file-text search may later add its own field, such as a snippet. The REST API is public, so this address and its rules are a contract.

The rules on the input:

- Search words that hold no word once punctuation counts as a space (missing, empty, only spaces, only `---`) are `400 validation_failed` on `q`.
- There is no shortest word. At most 300 characters and 20 words; more is `400 validation_failed` on `q`, naming the limit.
- A broken cursor, or one made for different search words, is `400 validation_failed` on `cursor`: the order depends on the words, so a cursor cannot carry over to new ones, unlike a documents-list cursor under a new filter.
- No other parameter is taken yet (no `sort`, `folder`, `tag` or `field`), so later ones can be added without changing what existing ones mean.
- No rate limit: search guards no secret, and its cost is capped by the limits above.

The web's results page is `/search?q=<search words>`; `&document=<id>` opens that document's details panel over the results and `&preview` (or `&preview=<number>`) its viewer, as on the Documents page. `/search` with no words is a calm "type something to search for", not an error.

## Considered Options

- **`?q=` on `GET /api/v1/documents`** (as Paperless-ngx does): the list's folder, tag and field filters would come for free, but with `q` the list would change its order (best first, not newest first), its cursor kind (the search provider's own, see ADR 0026) and the engine behind it, so every request would branch two ways, and the filters would still have to be passed to the provider for an outside engine.
- **A wrapped result (`{ document, ... }`)**: room for search-only parts, but the same item with added fields later breaks nobody and lets the web reuse its list row.
- **A cursor for other words carrying on**: it would page from a meaningless position and quietly repeat or skip results.

## Consequences

- Until the `key:value` words arrive, `:`, a leading `-` and quotes are ordinary punctuation; once they arrive, a saved link like `?q=invoice customer:acme` changes meaning. This is accepted.
- Clickable filters on the search page write search words into `q` instead of adding parameters; the endpoint also takes `tz`, answers `words` beside `items`, and counts the 20 words as free words only, other limits being search-word problems (see the ADR on search words being read by the api into plain conditions).
