# Plugin items follow the person's rights, and never show on documents the plugin can't see

A plugin acts as itself and sees every document that is not limited (see "A plugin sees everything that is not limited, and nothing that is"), so a click must never let a person do through a plugin what they couldn't do themselves. Every point of ADR 0107 therefore uses the same "visibility follows the call" rule as toolbar buttons and actions-menu items (see "Plugin buttons are drawn by PaperStack from the manifest, and shown only to people their call lets through"), with one more rule added for all document points: **no plugin item shows on a document the plugin can't see**. We chose hiding over showing items that always fail, because a tab that only says "Couldn't load" and a menu item that always answers "not found" look broken, and hiding them keeps the promise of a limited folder visible to its people.

## What each point needs

- **Tab and plugin fact**: a `read` call, so `documents.view` and View on the document.
- **Row-menu item**: its call's action and kind, as an actions-menu item: View for `read`, Edit for `change`.
- **List action**: the role must hold `needs`, and each selected document must give the person the level `needs` implies: View for `documents.view`, Download for `documents.download`, Delete for `documents.delete`, Edit for every other action (the default `documents.edit` included).
- **Settings section**: `plugins.manage` (Owner and Admins), in a signed-in browser session only. `GET /api/v1/plugin-ui` never lists settings sections, and an access token or plugin token gets `403`.

The plugin's approved scopes never decide what a person sees: the admin approved them when turning the plugin on, and a UI entry grants nothing beyond them.

## Hidden or greyed out

- The role lacks the action: hidden everywhere, and `plugin-ui` doesn't send the entry.
- One document (tab, fact line, row-menu item, and the toolbar, actions and sidebar) the person lacks the level on, or the plugin can't see: hidden.
- A selection: as `BulkActionGate` does for core bulk actions. Hidden when no selected document allows it. Greyed out with a note when only some do: "You can't edit 2 of the selected documents", or, for documents the plugin can't see, "Auto-tag can't see 2 of the selected documents". There is no "run on the allowed ones only": the person removes the others from the selection.

## On the server

- The api tells the web app, for each document, whether plugins can see it (one yes/no flag), so the web app can apply the rule above without asking per plugin.
- A plugin call on a document the plugin can't see gets the usual `404 document_not_found` before any plugin code runs.
- Starting a list action checks every selected id against the person's role, the level `needs` implies, and the plugin's Sight. If any one fails, nothing starts and no job run is made, with the same answer as for a hidden or refused document. It never runs on part of the selection.

## What admins see

The plugin's page in Settings → Plugins lists every entry of all eight points under "Adds to PaperStack", with who sees it worked out from its call or `needs` ("Members and up, with Edit on the document"), and the fixed line "Not shown on limited documents". Admins get no setting to change who sees an entry.

## Considered Options

- **A "who sees it" field per entry, or the plugin's scopes deciding**: either could disagree with the server check and show items that then fail.
- **Showing plugin items on limited documents and letting them fail**: simpler, but every such item looks broken and the person can't tell why.
- **Running a list action on the allowed documents and skipping the rest**: quietly doing less than asked surprises people, and the core Tags bulk action doesn't do it either.
- **Starting the allowed part of a crafted request**: the screen never offers it, so the server refusing the whole start keeps both in step.
