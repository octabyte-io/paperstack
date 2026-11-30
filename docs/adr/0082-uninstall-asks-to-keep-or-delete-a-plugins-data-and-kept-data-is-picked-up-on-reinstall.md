# Uninstall asks to keep or delete a plugin's data, and kept data is picked up on reinstall

What uninstalling a plugin (ADR 0077) does with its plugin data (ADR 0062):

- **The choice**: the uninstall dialog lists what always goes (the plugin's row and approval, its settings and secrets, its tokens and job runs) and then asks "Keep its data" (picked first) or "Delete its data". Delete is final: the Owner or Admin types the plugin's name to confirm. There is no undo and no waiting period. A plugin with no data skips the question.
- **Keep**: the plugin's tables stay as they are and nothing reads them. Settings → Plugins shows a "Kept" row with the data's size and two buttons, "Delete data" and "Install again". Installing the same plugin again, at the same or a newer version, picks the data up, and a newer version's migrations run on it as usual (ADR 0066). A folder older than its data is refused, as for any install. To start fresh, delete the data first. Kept data shows even when the plugin's folder is gone. Keeping when the organization has no rows in the plugin's tables keeps nothing: it is recorded as `data: none`, and the schema, once emptied, is dropped as on delete, so nothing stays behind that no button can remove.
- **Delete**: removes this organization's rows from every table in the plugin's schema, in one transaction, run by PaperStack with the plugin's own owner login, which has no rights outside that schema (ADR 0068). The schema, its logins and journal are never dropped while another organization still has rows in it; on a self-hosted install, with one organization, an empty schema is dropped with its logins. The plugin's own code never runs the delete. A test checks that core table counts don't change on keep or delete.
- **Audit and events**: one `plugin.uninstalled` entry records the choice as `data: kept | deleted | none`, and the `plugin.uninstalled` event carries the same value. Deleting kept data later is its own entry, `plugin.data_deleted`, which sends the event `plugin.data_deleted`. Installing again records on `plugin.installed` whether kept data was picked up.

We chose to ask at uninstall, with keep as the default, because that is the moment the admin is thinking about the plugin, and keeping is the only safe answer to a mistaken click. Deleting needs the name typed because nothing brings the data back.

## Considered Options

- **Always keep, delete later as a separate step**: a second trip just to free the data, and kept data piles up unnoticed.
- **Delete after a 7-day waiting period with undo**: needs a timer, an extra state and a second audit entry to guard what typing the name already guards.
- **Ask on reinstall whether to pick up or start fresh**: one more question at a moment nobody expects it; "Delete data" before installing again covers starting fresh.
