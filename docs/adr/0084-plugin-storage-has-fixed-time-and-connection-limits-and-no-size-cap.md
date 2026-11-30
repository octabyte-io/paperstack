# Plugin storage has fixed time and connection limits, and no size cap

Core's own database pool has no time limits, but a plugin's logins (see "Each plugin reaches the database only through its own two logins") do, so a broken plugin can't wear down the database core shares with it. All the numbers are fixed by PaperStack: no server setting, manifest field or admin setting changes them.

- **The plain login** (the one `ctx.db` and the api's records count use) carries `statement_timeout` 30 seconds, `idle_in_transaction_session_timeout` 30 seconds and `CONNECTION LIMIT` 10. They are set on the login itself and put back at every api start with the passwords (ADR 0083). A query or idle transaction past its limit gets PostgreSQL's usual cancel error, a connection past the cap gets "too many connections for role"; either way the try fails and is retried like any database error, and an app warning names the plugin.
- **A plugin migration** (ADR 0066), at api start and at Install, runs with `SET LOCAL lock_timeout = '1min'` and `SET LOCAL statement_timeout = '10min'` in its transaction. Hitting either is a failed migration: rolled back, data untouched, the plugin held off as "Update failed", tried again at the next restart. The owner login itself carries no limits, so its other work (deleting an organization's data) is not cut off.
- **No size cap** on a plugin's schema in v0.9: no warning and no refused writes. The "Data it keeps" line on the plugin's page is how an admin sees it. Size caps belong with Cloud quotas.

We chose 30 seconds to match the job and handler limit (ADR 0080), so the database stops what the worker has already given up on, and nothing is left holding locks after its try ended. The time limits are defaults the plugin's own SQL could switch off for its session; that is enough because self-hosted plugins are trusted and these catch mistakes (ADR 0070). The connection cap is a real wall, since the login can't change it, and it guards what core needs most: free connections. The migration limits are there because a migration waiting on a lock an old worker still holds would otherwise hang the api start for everyone, and one plugin must never stop the app (the same reason a failed migration only holds that plugin off).

## Considered Options

- **No database limits, relying on the 30-second try limit and process restart**: a cancelled try can leave its query running in PostgreSQL, and nothing stops a loop opening connections outside `ctx.db`.
- **A size cap that takes away insert rights past a limit**: PostgreSQL has no per-schema cap, so it needs a timed check and a new "full" state for plugins and the page, with no real need on self-hosted, where plugin rows are small next to the files.
- **A warning on the plugin's page past some size**: a number with nothing to base it on; the size is already shown.
- **Settings for the limits**: unlike how many jobs run at once (`PLUGIN_JOB_CONCURRENCY`), these are safety stops that don't depend on the machine; can be revisited for Cloud.

## Consequences

- A plugin that needs a query longer than 30 seconds must split its work, as with job items.
- With more than about four workers, a plugin's pools of 2 can reach the cap of 10 and some tries fail and retry.
- A slow upgrade migration on a large plugin table past 10 minutes can't run at api start; such work must be split across migrations.
