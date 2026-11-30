# Plugin data points at core records by plain ids and plugins clean up after themselves

A plugin row that names a core record (a document, version, folder, tag, field, option or user) holds that record's id as a plain value, never as a database link (foreign key) to a core table. It is the same id the API returns and events carry; there is no other id. PaperStack never reads, changes or deletes plugin rows when a core record goes away: cleaning up is the plugin's own job. A plugin that cares listens for the record's delete event (`document.deleted` when a document is deleted for good, `tag.deleted`, `folder.deleted`, `field.deleted`, `option.deleted`) and deletes or updates its own rows. A document moved to the trash is not gone, since it can be restored just as it was, so `document.trashed` is no reason to clean up.

Cleaning up is strongly advised but not enforced: a plugin that keeps copies of document content (text, titles, extracted values) should delete them on `document.deleted`, while rows holding only ids may stay. The example auto-tag plugin shows the pattern. Because a plugin can miss a delete (it was disabled, or started listening later), plugin code must also treat a 404 from the API for an id it holds as "gone" and carry on, the way core handlers count an event whose document is gone as done (ADR 0049).

When deleting a whole organization is added (Cloud only; self-hosted has one organization per install), PaperStack itself deletes that organization's rows from every plugin schema, by the organization each row carries, and never waits on plugins to do it.

## Considered Options

- **Database links from plugin tables to core tables**: deleting a document would either be blocked by a plugin row or cascade into plugin tables, so core would reach into plugin data, and each plugin's database login would need rights on core tables, against the wall between them (ADR 0062).
- **PaperStack deletes matching plugin rows itself**: core would have to know which columns of each plugin's tables hold which ids.
- **Require plugins to clean up**: PaperStack cannot see what a plugin stores, so the rule could never be checked.

## Consequences

- A plugin table may hold ids of records that no longer exist; plugin authors handle that as normal.
- Data a careless plugin copied from a deleted document can outlive it until the plugin's data is deleted on uninstall.
- Organization deletion on Cloud must sweep plugin schemas as well as core tables.
