# A document's and a plugin's full details live on their own page, and the details panel is a quick look

Clicking a document or a plugin opened a details panel that held everything: access, versions, every field and fact and the plugins' tabs and sections, and for a plugin its settings, commands, jobs, scopes and events. It grew into a long scroll where the few things people check most got lost, and no address led to one document or one plugin. Now each has its own page: the **document page** at `/documents/<id>` (the current file on the left, tabs for Details, Access, Versions, Activity and the plugins' tabs on the right) and the **plugin page** at `/settings/plugins/<name>` (a header, then Overview, Settings, Commands & jobs, and Scopes & events). The details panel stays as a **quick look**: for a document its first page, title, folder, tags, the fields filled in, a short facts card and the plugin facts; for a plugin its state, what it needs, whether its settings are done, its last job run and its next step. Both panels lead to the page with **Open details**.

Clicking a document's or a plugin's name opens its page, as a real link (Ctrl/Cmd-click and middle-click open a new tab); a click anywhere else on the row opens the panel, and double-clicking a document still opens the viewer. Copy link copies the document page's address. An old `?document=<id>` address still opens that document's panel.

## Research behind the split

Google Drive, Dropbox and M-Files keep a right-hand quick look and open a full view on demand. Paperless-ngx and Mayan show a full page with the file beside tabs. Nextcloud and VS Code give each plugin its own page. We keep the panel from the first group and the page from the second, and the plugin page from the third. A prototype of the trimmed panels and both pages, in light, dark and on a phone, was approved as the look to build.

## Considered Options

- **Keep everything in the panel and fold it into sections**: the scroll only moves into open-and-close boxes, and there is still no address for one document or plugin.
- **Only a page, no panel**: checking or tagging many documents in a row would mean leaving the list for each one.
- **Split the list and the details side by side on a page**: side details open as a floating panel from the right, never by splitting the page, and a wide file needs the room.
- **The title opens the panel and the row the page**: the large target would be the rare, slow action.
- **A page that opens over the list as a large dialog**: no address of its own to keep, share or open in a new tab.

## Consequences

- No api, api client, Plugin SDK, manifest or event change. The extension points keep their names (`document.tabs`, `document.sections`, `document.facts`); only where they draw changes: a plugin's tabs and sections draw on the document page, and its plugin facts both on the page and in the panel. A settings section draws on the plugin page's Settings tab.
- The Activity tab, shown only to someone who may read the audit log, lists the audit entries whose subject is the document and links to the audit log filtered to it.
- Upload new version, Access and Versions live only on the document page; Move to trash stays in the ⋯ menu of both.
- The plugin page is for the Owner and Admins, as Settings › Plugins is; Uninstall stays only in its ⋯ menu, since it deletes data.
- This amends "A sandboxed section talks to our page over a private bridge, and every section gets an API client sent through our page", "What tabs, fact lines, list actions, row-menu items and settings sections declare in the manifest, and what they get" and "A plugin's settings section runs settings calls for Owner and Admins and never saves plugin settings", each in its own amendment.
