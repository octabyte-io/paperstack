# Plugin buttons are drawn by PaperStack from the manifest, and shown only to people their call lets through

A plugin's manifest describes its document UI in two new fields, both checked like every other field (ADR 0069), so a mistake makes the plugin "Can't be read".

`calls` is a top-level list shaped like `jobs`. Each entry has a `key`, a `label` (the audit log's "ran Re-tag"), a `kind` (`read` or `change`) and `needs`, the one PaperStack action it needs. A `read` call always needs `documents.view` and may leave `needs` out. A `change` call may name any action PaperStack has and defaults to `documents.edit`. The kind also sets the document access the person needs: view for `read`, edit for `change`. An unknown action makes the plugin "Can't be read". This is where the action and kind of a plugin call (see "A plugin call runs the plugin's code at once, only for a person the api has checked") are written.

`ui` holds `file` and an optional `css` (see "Trusted plugin UI is a prebuilt file in the plugin folder..."), plus one list per extension point: `toolbar`, `actions` and `sidebar`. Toolbar buttons and actions-menu items are drawn by PaperStack itself from the manifest. Each has a `key`, a `label`, an `icon`, the `call` it runs (`read` or `change`) and an optional `confirm` text, as plugin commands have. A click runs the call straight away, so no plugin browser code is involved. Only a sidebar section is plugin code: the UI file exports a component under the section's `key`, and the section has a `title` and may name a `read` call for its data. `file` is needed only when there is a section.

- `icon` is a Lucide icon name that PaperStack knows. `label` and `title` are plain text of at most 40 characters. Keys follow the job-key rules and are unique within the plugin.
- Each plugin may have at most 1 toolbar button, 5 actions-menu items and 1 sidebar section.

## Who sees it

An entry shows only when all of these are true:

1. The plugin is installed and on in the organization.
2. It is not held off (this includes "needs settings").
3. The person's role holds the action of the entry's call.
4. The person has the access the call's kind needs on this document.
5. The document is not in the Trash.
6. The plugin can see the document: it is not limited and not inside a limited folder (added by "Plugin items follow the person's rights, and never show on documents the plugin can't see").

Being official (ADR 0090) is not one of these rules. It only decides how a section shows: natively, or in a sandboxed frame (see "A sandboxed plugin screen is one page per plugin, served by the api under the plugin's UI address"). Buttons and menu items carry no plugin code, so they show the same way for every plugin.

A section with no call needs only `documents.view`. An entry has no "who sees it" field of its own. Visibility always follows the call, so it matches the server check exactly and a shown button never fails with `403` or `404`.

Anyone signed in can read `GET /api/v1/plugin-ui` (`@AnyRole()`), which stays apart from the admin-only `/api/v1/plugins`. For the person's organization it lists only the plugins passing rules 1 and 2, each with the entries the person's role allows and its fingerprinted UI and CSS addresses, or, for a plugin that isn't official, its frame address instead. It never lists settings, scopes or plugins that are off. The web app applies rules 4 to 6 per document.

There is no live push. The web app reads `plugin-ui` again whenever a document page opens and whenever the tab comes back into focus. The Admin who turns a plugin off sees its UI go at once in their own tabs. A click on a plugin that has just been turned off gets `409`, and the web app then removes that plugin's entries from the page at once, with the note "Auto-tag was turned off". The server refusing the click is what keeps that short gap safe.

The approval pop-up doesn't change, because UI grants nothing that the call check doesn't already hold, and adding UI never asks for approval again. A plugin's page in Settings → Plugins lists what it "Adds to PaperStack": each entry, where it sits, and who sees it, taken from the action ("Members and up").

## Considered Options

- **Every entry, buttons too, as plugin code**: more freedom, but buttons might look wrong in Frost, appear only once a file has loaded, and break in the browser.
- **The call written inside each UI entry**: a toolbar button and a menu item couldn't share one call, and server code would be split across the UI lists.
- **A "who sees it" field on each entry**: it could disagree with the call's action and show buttons that then fail.
- **Opening `/api/v1/plugins` to everyone**: it would show settings and plugins that are off, and blur the `plugins.manage` wall (ADR 0077).
- **Live push (server-sent events)**: a whole new system to save the seconds before a tab is focused again.
