# AI suggestions live in the AI plugin's own tables, per document, and are accepted through the API as the person

The official AI plugin keeps its work in its own tables (ADR 0062), the way OCR keeps its status (ADR 0115), in two parts. An **AI run** row per document says where the AI stands with it: waiting, failed (with a reason from a fixed list), skipped (in the trash) or done, which version's text it read, when, and whether it started on upload or a person pressed "Suggest" (and who). An **AI suggestion** row per suggested value holds its kind (title, description, tag or field value), the value, its state (suggested, accepted, rejected) and who decided and when. Rows belong to the document, not the version, and a later AI run never wipes accepted or rejected rows: a rejected suggestion stays rejected, and an accepted one is never offered again, even after the value is changed by hand. A failed run makes no suggestion rows.

Accepting writes the title or description through the section's `api` client **as the person who clicked**, checked against their own rights, and then tells the plugin it was accepted; the value stored is the text actually written, so a person may change the suggestion before accepting. The audit log names the person, and the plugin it came through (ADR 0091), never the plugin as the doer, the same way accepted tags are created and added. Rejecting changes nothing in the document, so it is kept only in the plugin's row. A write that fails leaves the suggestion waiting, never rejected; a suggestion someone already decided in another tab is left as it is, with a plain message.

## What happens when things change

- **Title or description changed by hand**: a waiting suggestion stays, shown beside the new current value, and Accept still replaces it. A value typed that equals the suggestion counts as used and is no longer offered.
- **New version**: suggestions stay and can still be accepted; the run row says which version they were made from. Each new current version also gets one run, which replaces the waiting suggestions (ADR 0124).
- **Trash**: rows are kept untouched (ADR 0065). Core shows no plugin section on a document in the trash (ADR 0101, ADR 0111), so nobody can Accept, Reject or Suggest there; if the document is trashed while the section is open, its rows turn read-only with no buttons, asking to restore the document first. A job that finds its document in the trash stops without sending the text to the provider and marks the run skipped; after a restore "Suggest" is offered again.
- **Deleted for good**: on `document.deleted` the plugin deletes the document's run and suggestion rows, since they hold copies of content; a job for a document already gone ends quietly.
- **Plugin turned off**: rows stay and the section isn't shown. Turning off stops waiting jobs for good (ADR 0079), so their runs show as failed, "Stopped when the AI plugin was turned off", never as waiting forever. Turning it back on starts no catch-up.
- **Uninstalled**: as for every plugin (ADR 0082); kept data comes back on reinstall, deleted data leaves every document with "Suggest" again. Accepted titles and descriptions are the document's own and stay either way.
- **Failed run**: counts as no suggestions yet, so editors get "Suggest again"; a waiting run offers no button, since its job is keyed.

## Considered Options

- **The plugin writes the accepted title itself**: one step instead of two, but the audit log would show the plugin as the doer, and a person could change through the AI what their own rights don't allow.
- **Suggestions kept per version, or replaced on each run**: a new run would bring back suggestions people already rejected, against the rule that a rejected suggestion stays rejected.
- **Drop suggestions on any save of the document** (as Paperless-ngx does): a suggestion comes from the file's text, not the old title, so it is still good after a rename, and losing it is a known complaint.
- **Keep suggestions in core beside the document**: core would hold one plugin's own outcomes, which ADR 0114 decided against for plugin text.
