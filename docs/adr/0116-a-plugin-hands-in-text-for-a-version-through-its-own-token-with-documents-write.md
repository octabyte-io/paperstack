# A plugin hands in text for a version through its own token, with `documents:write`

Plugin text (ADR 0114) arrives through one public door: `PUT /api/v1/documents/{id}/versions/{number}/plugin-text` (operation `setPluginText`, so `ps.versions.setPluginText({ id, number, body: { text } })` from the plugin SDK's client). The body is JSON `{ "text": "..." }`, leaving room for more fields later; the answer is `200` with `{ plugin, cut, savedAt }`, the shape of an entry in the text endpoints' `pluginTexts`, without the text.

## Who may call it

- It needs `documents:write` (the `documents.edit` action), not a new scope: adding the words a document is found by is editing it, the spec's own OCR manifest asks for a write scope, and the auto-tag plugin set the same pattern (ADR 0081). The 9 scopes of ADR 0063 stay 9.
- Only a plugin's own plugin token gets through. A browser call, a person's access token, or a person's call from a plugin screen (ADR 0091) is refused with `403 plugin_only`: every saved text belongs to a plugin's fixed name, and letting people type hidden search words into documents would be a different feature. A "read again" button works by starting a plugin job, which calls as the plugin.

## What it does

- It may write any version, by its number, not only the current one: the words belong to the version whose file was read, and a version uploaded meanwhile must not throw that work away.
- The text is tidied as plain text and kept like file text: the first 1,000,000 characters, `cut` set when shortened. This route alone accepts bodies up to 8 MB; a bigger one is refused with `413 text_too_large`. An empty `text` is "read fine, no words". A plugin that couldn't read hands nothing in.
- A hand-in replaces the plugin's own row for that version (ADR 0114). The same text again changes nothing: no entry, no event, `savedAt` unchanged.
- A change writes the audit entry `version.text_saved` (doer the plugin, subject the document, details the version number and `cut`), which sends the event `version.text_saved` with `{ versionId, plugin }`. Plugins with `documents:read` hear it, except the one that sent it (ADR 0067), so the AI plugin can start when OCR's words arrive. Events come only from entries (ADR 0041), so the event needs the entry.
- A document the plugin can't see (ADR 0061), one in the trash, or one deleted for good meanwhile answers `404 document_not_found`; a missing version `404 version_not_found`, as for every other plugin change. The OCR plugin counts such a 404 as nothing left to do, not as a failure.

## Considered Options

- **A new `text:write` scope**: the narrowest approval, but a 10th scope on every token form and in the plugin contract for one endpoint.
- **People's tokens too**: the row would need an owner that isn't a plugin, and search words nobody can see would become a way to game search.
- **Only the current version**: work finished after a new upload would be refused and lost.
- **No entry and no event**: quieter log, but the AI plugin would have no signal that text arrived.
- **A `text/plain` body**: avoids JSON escaping, but can't carry anything besides the words later.
