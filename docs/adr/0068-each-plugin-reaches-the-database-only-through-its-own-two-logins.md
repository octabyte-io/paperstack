# Each plugin reaches the database only through its own two logins

PostgreSQL itself stops a plugin from touching core tables or another plugin's data. Each plugin gets two database logins of its own:

- An **owner** login (such as `plugin_auto_tag_owner`). It owns the plugin's schema and is the only login that runs the plugin's migrations.
- A **plain** login (such as `plugin_auto_tag`). `ctx.db` connects with it through a small pool of its own, and it may only read and write rows in that schema.

Neither login has rights outside the plugin's schema. Each plugin login also loses PostgreSQL's default open doors: no rights in `public`, no running core functions, and connect rights for its own logins only. A query that touches anything else gets PostgreSQL's own "permission denied" error, unchanged, and the hook, handler or job fails like it would on any other database error. The api or worker logs the failure as a warning naming the plugin; it is not an audit log entry, because nothing changed. Core data is reached only through the public API with the plugin token, never through a grant or view on core tables.

We chose separate logins over switching one shared connection to the plugin's role (`SET ROLE`), because `ctx.db` may run raw SQL and one `RESET ROLE` undoes the switch. We chose them over checks in the SDK or a review at install, because raw SQL slips past the first and nobody does the second on self-hosted. We chose two logins over one, because a plugin's migrations are its own SQL: run with core's login they could change core tables, and a running login that owns its tables could switch off row-level security on them.

## Consequences

- Each plugin uses a few connections of its own: none kept in the api, and at most 2 per plugin process in the worker, closed when idle (see "A plugin's database logins are worked out from the install key and handed to its process"), so 10 busy plugins on one worker use at most 20 of PostgreSQL's default 100.
- Core's database login must be able to create and drop logins (`CREATEROLE`).
- This is the database wall only. While self-hosted plugins run inside the app's process, a plugin written to cheat could read core's own database password from the process; keeping that out is the job of the code wall around plugin code, and only an out-of-process runner that holds just the plugin's logins closes it fully.
- Plugin tests use the same limited login, so a plugin that touches a core table fails while it is being written.
- Core table and column names stay visible in PostgreSQL's catalogue; their rows do not.
