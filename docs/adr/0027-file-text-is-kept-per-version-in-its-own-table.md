# File text is kept per version in its own table

The words read from a file (file text) are kept for each version, not each document, in their own table `document_version_texts`, one row per version and **source** (`file` now; plugins' text arrives beside it, see ADR 0114). Search only looks at the rows of a document's current version, but older versions keep theirs: nothing is ever overwritten, so a new version being read never races the old text and OCR only adds rows beside the text already read instead of replacing it.

- Columns: `version_id` (deleted with its version, `ON DELETE CASCADE`), `source`, `organization_id`, `config` (the text search configuration the words were split with, copied onto the row so an organization can change its language later), `body`, `cut`, `tsv` (filled by the worker with `to_tsvector(config, body)`), `failed_at`, `created_at`; a GIN index on `tsv`.
- `body` holds at most the first 1,000,000 characters, and always exactly the text that was indexed, so a snippet never shows words that can't match. If PostgreSQL still refuses the `tsvector` as over 1 MB (`54000`), the worker halves the text and tries again. The row's `cut` says whether the text was shortened (at 1,000,000 characters, by halving, or at the reader's own output cap); why and where is only logged. Rows saved before `cut` was kept count as cut only when their body is exactly as long as the 1,000,000-character cut leaves it.
- A file read fine with no words gets a row with an empty `body`, so "read, nothing there" differs from "not read yet". A read that fails for good (a locked or broken file, or one over its time or memory limit) gets a row with `failed_at` set, an empty `body` and no `tsv`, so it never matches and is not read again; the reason is only logged. A read that only failed for a passing reason writes no row, so it can be read again later.
- Moving a document to the trash keeps its rows (search skips trashed documents); deleting it for good removes them with its versions.
- The worker writes the table itself; the PostgreSQL search provider reads it. The provider interface (ADR 0026) gets no new call, and the table stays the true copy of the text even if an outside engine arrives.

## Considered Options

- **One text per document, overwritten by each new version**: while the new version is read the document has no text, and restoring an old version must read its file again.
- **Columns on `document_versions`**: measured at 69 MB of WAL for a one-column update of 1,000 rows, against 0.4 MB on a separate table.
- **One row per version that OCR replaces**: loses the typed text of files that are partly typed and partly scanned.

## Consequences

- Old versions' text takes space although it is never searched; searching it later needs no new data.
