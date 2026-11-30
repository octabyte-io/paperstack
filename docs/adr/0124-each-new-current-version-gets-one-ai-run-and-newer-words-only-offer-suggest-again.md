# Each new current version gets one AI run, and newer words only offer "Suggest again"

Every new current version gets fresh AI suggestions, not only a document's first version. Uploading a version and restoring an old one count the same way, because both make a new current version. The AI starts on that version's first real words under the rules of ADR 0122. Each version gets at most one automatic run. The document keeps its one **AI run** row (ADR 0123), which now describes the latest version's run.

- **Replacing unanswered suggestions**: the previous version's still-waiting suggestions are removed only when the new version's suggestions arrive. Until then they stay, marked with the version they were made from. If the new run fails, is skipped, or finds no words, they stay as well.
- **Decided suggestions are the document's memory**: accepted and rejected rows are kept and never offered for a click again. A new run drops any value that already was accepted or rejected on this document, the same rule as for suggested tags. Accepted titles and descriptions stay written.
- **Late runs**: a run for a version that is no longer current saves nothing. If it hasn't sent the text to the provider yet, it doesn't send it.
- **New words for the same version** ("Read again", "Run OCR", later pages of a long scan, OCR's words arriving on a mixed PDF): nothing runs on its own, and ADR 0122's "first result wins" stays. When OCR hands in different words for the current version after its run read the text, the run row is marked, and editors see "More words were read since these suggestions were made" with a "Suggest again" button. Pressing it runs once more on all the words there now. That run replaces waiting suggestions under the same rules.

## Considered Options

- **Re-run on every OCR hand-in or "Read again"**: uses all the words, but costs one provider call per page and changes the suggestions while someone is reading them.
- **Remove old waiting suggestions as soon as a new version is uploaded**: simpler, but a blank or failed new version would leave the section empty for no reason.
- **Make no suggestions for a restored version**: saves one call, but it needs a second rule. The memory of decided values already keeps repeats from coming back.
- **Let late runs for old versions save their result**: would mix suggestions from two files, and suggestions are never made for older versions.
