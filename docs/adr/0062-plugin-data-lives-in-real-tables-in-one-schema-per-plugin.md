# Plugin data lives in real tables in one schema per plugin

A plugin keeps its plugin data in real tables it defines with Drizzle inside its own PostgreSQL schema (`plugin_<name>`, such as `plugin_auto_tag.tagged_documents`), ships the generated SQL migration files with the plugin, and reads and writes through a Drizzle database handle the SDK context gives it (`ctx.db`), which may also run raw SQL. Inside its schema a plugin may run any SQL (filters, counts, joins between its own tables, its own indexes); it never reads or joins core tables, and gets core data only through the API. On Cloud there is one schema per plugin shared by every organization, with each row carrying its organization, like core tables.

We chose real tables over a key-value or document store that PaperStack runs, because plugins need real queries ("everything auto-tag tagged this week") and the spec already pictures plugin tables; small state fits a one-row table, plugin settings cover most key-value needs, and a store can be added later without breaking anything. We chose a schema per plugin over table-name prefixes in the core schema, because a schema makes deleting a plugin's data, measuring its size, keeping its own migration journal and walling off its database login clean and certain, where prefixes rely on names that can clash (`auto` against `auto_tag`). We chose one shared schema per plugin over one per organization, because thousands of copies would make every upgrade run thousands of times.

## Consequences

- The shape does not depend on where plugin code runs: whether the Drizzle handle comes from a pool inside the app or a login handed to a separate container is decided once that is known.
- A plain `pg_dump` includes every plugin schema, so v1.0 backups need nothing extra for the tables themselves.
- Schema names are cut to 63 bytes and may not start with `pg_`, which limits plugin names.
