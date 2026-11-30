# The OCR plugin keeps each version's OCR status in its own table, and its section reads the words from core

A document's **OCR status** (Waiting, Reading…, Done, Failed, Skipped, with its reason, language, page count and when) is kept by the official OCR plugin in its own table (ADR 0062), one row per version. Each row also says whether the read was automatic or asked for. A version with no row is "Not read yet". Core keeps only the read words (ADR 0114), and it never keeps failures, so the only one that knows a reason is the plugin.

The OCR section reads these two things separately. A small `status` plugin call answers the status row, well under the 64 KB answer limit of a plugin call (ADR 0086). Only when the status is Done does the section get the words, from the OCR plugin's `pluginTexts` entry on the document's text, read through the section's `api` prop. That read is checked as the person and has no 64 KB limit, so a scan of hundreds of pages (up to the 1,000,000-character cut) still comes back whole.

## Considered options

- **One call answering status and text**: simple, but a 40-page scan's words (about 120 KB) go over the 64 KB answer limit.
- **Status kept in core beside the text** (a status or `failed_at` on the plugin's text row): ADR 0114 decided against this. It would make core hold one plugin's own outcomes.
- **Status worked out from the plugin's job runs**: runs are kept only 30 days (ADR 0075), so a document's status would fade away.
