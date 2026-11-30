# Every plugin row carries its organization, filled and guarded by the database

Every table in a plugin's schema must have an `organization_id` column, declared with one ready-made SDK column helper, and PaperStack refuses to install or upgrade a plugin whose tables lack it. Plugin code never writes it: the database fills it from "the organization this work is for", which PaperStack sets for each transaction on the plugin's Drizzle handle (`ctx.db`). Row-level security is switched on for every plugin table from v0.9, on self-hosted too, and binds the plugin's plain login that `ctx.db` uses (see "Each plugin reaches the database only through its own two logins"): rows of other organizations are invisible and can't be written, and with no organization set the plugin sees nothing and can insert nothing. `ctx.db` is tied to exactly one organization, the one whose event, job or command the plugin is handling; there is no way across organizations and no install-wide plugin rows. A unique index or constraint must include `organization_id`, except a single-column primary key (ids such as document ids are already unique across the install); install refuses anything else. Migration files are the one exception to the one-organization rule: PaperStack runs them once for the whole install with the plugin's owner login, which owns the tables and so is not bound by the policy (it is not forced), so a data fix reaches every organization's rows. Code running where no organization is known gets no `ctx.db`, and using it is a clear error.

We chose this over leaving the column and the filter to the plugin, and over row-level security only once Cloud arrives (as ADR 0002 does for core tables), because plugins are other people's code we can't fix later: a plugin tested only on a one-organization install would never notice a missing filter or a too-wide unique index, and would leak or clash the day it runs on Cloud. Doing it now means a plugin written today runs unchanged on Cloud, and every plugin test walks the Cloud path from day one. The running login can't turn row-level security off because it does not own the tables, but its raw SQL could still change the organization setting, so for now this catches mistakes, not a plugin that means harm; the Cloud runner must hand the organization in where plugin code can't change it.

## Considered Options

- **The plugin adds and fills the column itself**: one forgotten insert works on self-hosted and breaks on Cloud.
- **PaperStack rewrites the plugin's migrations to add the column**: fragile, and the author's Drizzle tables would no longer match the database.
- **Row-level security only for Cloud**: every plugin that skipped the filter would need changing when Cloud ships.

## Consequences

- A self-hosted install pays one extra column and an index starting with the organization on every plugin table, one small setting per transaction, and a check that always passes; there is nothing to set up or see.
- After a transaction-local setting ends PostgreSQL reads it as `''`, not NULL, so the policy must treat an empty value as "no organization".
- Where a plugin's code has no organization (start-up, any install-wide hook) it can't read or write plugin data.
