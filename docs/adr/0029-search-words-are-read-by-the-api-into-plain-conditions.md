# Search words are read by the api into plain conditions

Search takes everything a person can narrow by as search words inside the one `q` of `GET /api/v1/search` (ADR 0028), never as `?tag=` or `?field=` beside it: `invoice customer:acme tag:paid,overdue -type:pdf after:2024-01`. The api reads the words, looks up every name, and hands the search provider (ADR 0026) plain data naming only ids, so the name rules and the hints live in one place and another engine never deals with names. The words are a public contract, as the REST API is public.

## The words

- **Splitting** is a small reader of our own (no library), shared by the api and the web in one package, which turns the text into free words and `key:value` words with their start and end in the text and never fails: an unclosed quote runs to the end. For a key word it also gives the operator typed after the colon (`:` when none), where the key ends and the value starts, and the value read as a comma list, each value with its text and place, a quoted one whole (`by:me,"Sara Khan"` is one word with the values `me` and `Sara Khan`). The web uses it only to add, replace and remove words in the box and to tick its filter buttons; the api alone looks up names for the search.
- **Free words** match as decided for search by name and file text. A quoted free word (`"annual report"`) matches its words next to each other, in that order, punctuation still counting as a space. A leading `-` leaves out what a word matches.
- **Key words**: a key word is one whose key starts with a letter or is quoted (`10:30` and `https://…` stay free words); only the first colon splits key from value. Built-in keys are `tag`, `type`, `by`, `after`, `before`, `on`, `has` and `no`; any other key is a field's name, ignoring case, quoted when it holds spaces; a built-in key wins a clash, and a quoted key always means a field. Values are quoted with `"` (`\"` and `\\` inside), plain value means _contains_ on text and link and _is_/_on_/the option's name elsewhere (`:=` for _is_ on text), numbers and dates take `>`, `<`, `>=`, `<=` and inclusive `a..b` (open with `*`), dates are `2024-01-15`, `2024-01` or `2024`, a repeated key means all of, a comma means any of on list keys only (`tag`, `type`, `by`, select, multi-select and people fields, which take `:=` the same as a plain colon, names being matched whole; `on:=` is `on:` too), `-` means not (a document with no value counts as not matching), and `has:`/`no:` ask for a filled or empty value. Dates and date-and-time days are judged in `?tz=` (UTC when left out), as on the documents list (ADR 0021).
- **Only key words** is a search too (`q=tag:paid`, `q=-tag:paid`); with no free word there is nothing to rank, so results come newest first.

## The limits and the mistakes

- No word at all, or more than 300 characters, stays `400 validation_failed` on `q`.
- Anything else not understood stops the search and answers `400 search_words_not_understood` with `problems`, every one at once, each `{ word, start, end, kind, key?, suggestion?, choices?, example?, cap? }`: `kind` is `unknown_key`, `unknown_value`, `wrong_value`, `missing_value`, `too_many_words`, `several_people` or `builtin_key_wins`; `key` is the key the api read the word as when it found one (a built-in name, or the field's id, name and type; with `unknown_key` only `has` or `no`, whose key after the colon is unknown); `suggestion` is the whole corrected word (one guess, at most 2 letters off); `choices` are the emails when several people share a name; `example` is a select or multi-select field's first option's name with `wrong_value`; `cap` is `{ words, most, count }` with `too_many_words` (which words are capped: `free`, `key` or `field`, how many a search takes and how many were typed). The web writes the sentences from these alone, never matching field names or built-in keys itself.
- The caps are problems of kind `too_many_words`: at most 20 free words, 10 key words (built-in keys, negated words counted, a comma list counting once) and 5 field words.
- A name that isn't found is a problem, never the list's `404 field_not_found`, `tag_not_found`, `option_not_found` or `user_not_found`, which stay for its id-based filter: a typed name is a typing mistake, not a missing record.

## The answer

Each page is `{ items, nextCursor, words }`. `words` lists every part as understood: the text typed, its start and end, free or key, negated or not, the key (a built-in name, or the field's id, name and type) and the values it resolved to (tags and options as id and name, people as id, name and email, file types, a date range, a number or range). The search page's filter buttons don't read their ticks from it: they read the search words of the search that last ran (its `q`) with the shared reader and match each word against their own menu's choices (case ignored, only words shaped exactly as the menu writes them), so they still work when a mistake stops the search and there is no answer. Anything else, such as a `-` word, a comma list on tags or a name not in the menu, ticks nothing and stays only in the box. The web still never resolves names for the search itself. The cursor stays the provider's own and is tied to the whole `q` as typed and `tz`; sent with other words or another zone it is `400 validation_failed` on `cursor`.

## The provider's input

`search({ organizationId, words, conditions, asked, cursor?, limit })`: `words` are the free words (plain or quoted, each maybe negated), `asked` the search as asked (the whole `q` as typed and `tz`), which the provider ties its cursor to, `conditions` a list of plain conditions with a `not` flag (tags any of ids, file types any of MIME types, uploaded by any of user ids, uploaded within a start and end time, a field id with a condition and its values, filled or empty). The PostgreSQL provider builds them with the same SQL as the documents list's field and tag filters, split from the checking of what was sent so both share it.

## Considered Options

- **`?tag=` and `?field=` beside `q`**: a second way to say the same thing, to keep in step with the words; the search page's filter buttons write words anyway.
- **The provider reading names or the raw words**: every engine would repeat name lookup, case rules and hints.
- **Ticks from the answer's `words`**: no ticks at all when a mistake stops the search, which is exactly when a person needs the buttons to fix it. Matching only the exact shape a menu writes against its own choices copies none of the api's harder rules (a field beaten by a built-in key, `me`).
- **Unknown names as `404`s like the list**: one mistake at a time, by kind, while a person typing wants every hint at once.

## Consequences

- Clickable filters on the search page add no parameters to the endpoint; ADR 0028's "filters as their own parameters" does not happen.
- A tag, field or option renamed after a link was shared changes what the link's words mean, or makes them a problem with a guess.
- A new key or value form is a change to a public contract and comes with an update here.
