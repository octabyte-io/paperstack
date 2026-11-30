# Plugin text is kept beside file text, one row per version per plugin, and searched alike

Any plugin with the right scope may hand PaperStack words for a version (the OCR plugin first). We keep them in `document_version_texts` beside the file text (ADR 0027), as at most **one row per version per plugin**, marked with the plugin's fixed name, and search treats them like the file's own text. Keeping it in PaperStack's own table, not the plugin's, is what lets the words stay searchable after the plugin is turned off or uninstalled, even with "delete its data".

## How a row says where its words came from

- `source` is `file` (PaperStack read the file) or `plugin`; a new `plugin_name` column holds the plugin's fixed name for `plugin` rows and is empty for `file`. A version has at most one `file` row and one row per plugin name. The fixed `ocr` source ADR 0027 foresaw is dropped: it could only ever belong to one plugin and would not say which.
- A plugin's next hand-in for a version replaces its own row for that version and never touches another source's row.
- The plugin's name, not its install, owns the row: text stays when the plugin is turned off or uninstalled, and a plugin installed again under the same name owns its old rows again. Removing a plugin's text is not offered yet.
- The same limits as file text apply: at most the first 1,000,000 characters, halved if PostgreSQL still refuses the words, `cut` set when shortened, and an empty `body` for "read fine, no words". A plugin row never has `failed_at`: a plugin that couldn't read a file hands nothing in, and the failure shows only in its job runs and the logs.

## How search mixes the texts

- A document matches a free word when its names, or **any** text of its current version (file or plugin), hold it. Different words may be found in different texts; a quoted free word's words must be next to each other inside one text. Older versions' texts are kept but never searched.
- A document found by its names still ranks first. One found only by its texts ranks by its best-matching text; plugin text counts the same as file text, so a scanned image (no words of its own) is never pushed below typed files for the same words.
- The snippet quotes one text, the best match, the file text winning a tie; quotes from different texts are never mixed, and the snippet does not say which text it came from.

## How the text is read back

`GET /documents/:id/text` and `GET /documents/:id/versions/:number/text` keep `text`, `state` and `cut` as the file's own text, unchanged, and add `pluginTexts`: one `{ plugin, text, cut, savedAt }` per plugin that handed text in for that version. Whoever may read the file text may read these too.

## Considered Options

- **A fixed `ocr` source**: only one plugin could write it, and nobody could tell which.
- **Labels a plugin picks itself (`ocr`, `summary`, …)**: free-form names are what the research on other systems warned against; one text per plugin is enough for now.
- **Ranking plugin text below file text**: an image has only plugin text, so it would only push down the documents OCR exists to make findable.
- **One list of all texts in the text endpoints, or a `?source=` option**: the first breaks every caller (such as the `word-count` plugin), the second needs one call per text.
