# The AI starts on the first real words a version has and never waits for OCR to finish

The AI plugin learns about words from two signals: core's `version.text_read` for the file text (ADR 0121) and `version.text_saved` for plugin text (ADR 0116). It counts only the OCR plugin's plugin text. The OCR plugin hands in its words again after every page it reads, and the AI cannot tell when OCR is done, because OCR's status lives in OCR's own tables and plugins can't call each other (ADR 0068, ADR 0086). So the AI starts its one run for a version as soon as that version has real words to work from, and it does not wait for OCR to read more pages.

- On `version.text_read`: it starts if the file text or OCR's text has real words, and otherwise waits.
- On OCR's `version.text_saved`: it starts if core is done with the file text (read or failed), or if the version is a type core never reads (images). For a PDF whose file text is still not read, it waits for `version.text_read`.
- Either signal for a version that is not the current one is ignored.
- The run reads both texts as it starts and sends the file text first, then a blank line, then OCR's text, all within the same 20,000-character limit.
- The run is keyed by the version and starts only while the document has no suggestions. Later hand-ins start nothing, so a long scan's suggestions may come from page 1 alone.
- The "Suggest" call accepts the file text or OCR's text.

## Considered Options

- **Start again on every OCR hand-in and replace the suggestions**: uses the whole document, but costs one provider call per page and changes the suggestions while someone is reading them.
- **Wait for OCR to finish**: the AI can't see OCR's status, so it would need a new public door into another plugin's state.
- **Count any plugin's text**: other plugins may hand in codes or translations, not the document's words, and the AI already needs OCR.

## Consequences

- A text PDF, image, scanned PDF and mixed PDF each start exactly once, on the first real words. With Auto OCR off, a scan waits until someone presses "Run OCR".
- After a "Run OCR" on a text PDF, the typed pages may be sent twice, which only uses up some of the limit.
- Later words offer "Suggest again" and never start a run on their own. Each new current version gets its own run, so "only while the document has no suggestions" becomes "only while that version has no run" (ADR 0124).
