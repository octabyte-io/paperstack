# Plugin data in tests runs on PGlite, with the production rules

In the test environment, `ctx.db` sits on PGlite, a real PostgreSQL that runs inside Node. It is an optional peer dependency (see "The plugin test utilities ship inside the SDK and work with any test runner"). Only a plugin with a `migrations/` folder needs it, and a plugin without one never starts it.

`ctx.db` is the same node-postgres Drizzle handle the plugin gets in production. It runs on a small adapter over PGlite, with the same "each query in a short transaction that sets the organization first" logic, shared with the production runner rather than copied. The test environment copies the production rules for plugin data:

- the plugin's real `migrations/` folder runs, read the way production reads it, as the owner role, in schema `plugin_<name>`;
- the same table check runs, and a table without `organization_id`, a unique index that leaves it out, or a `SECURITY DEFINER` function fails with the same message an install would show;
- row-level security is switched on, and plugin code runs as the plain role, so touching core tables or `public` gets PostgreSQL's own "permission denied";
- with no organization known, `ctx.db` throws the production error;
- when a migration fails or the table check refuses it, `createTestEnvironment()` fails at once with the message an install would show.

These rules (the table check, the guard and the migration reader) come from one shared place used by both the api and the SDK's `/testing` entry, not from a second copy. PGlite always signs in as a superuser and the plain role is reached with `SET ROLE`, so, as in ADR 0071, tests catch mistakes, not a plugin that cheats.

A test seeds and reads plugin data through `ps.db`, a Drizzle handle like `ctx.db`, used with the plugin's own table objects. It runs as the same plain role, so the organization fills itself in and the same rules apply. By default it works in the organization the plugin works for, and a test may ask for a second organization to show that rows don't leak between them. Each `createTestEnvironment()` gets a clean database of its own, made with `clone()` (about 0.4 s) from a copy migrated once per test process and remembered by the migrations' contents. `ps.close()` throws it away, and a missing `close()` must not leave the test run hanging. One switch, `ps.failDatabase(error)`, makes the plugin's next database statements fail with a chosen error, for failures PGlite can't cause for real, such as a lost connection.

## Considered Options

- **Hand-made stand-ins** (like auto-tag's old `StandInDatabase`): instant, but they understand only the statements they were written for and can't check grants, row-level security or defaults, so the stand-in decides what the author sees.
- **pg-mem**: it can't parse roles, row-level security, policies, grants or triggers.
- **A real PostgreSQL server as an option**: needs Docker or an installed server. It can be added later without breaking anything.
- **Drizzle's own PGlite driver for `ctx.db`**: a slightly different type and behaviour from production, so a test could pass on code that fails there.
- **One database per test file, each test rolled back**: cheaper, but the plugin's own transactions become nested savepoints and a missed rollback lets tests see each other's rows.

## Consequences

- A test that uses plugin data costs about 0.4 s to set up and about 0.7 GB of memory while it is open.
- PGlite has one connection, so two of the plugin's transactions at once wait in line instead of truly racing; database races can't be shown in these tests.
- PGlite is pre-1.0, so the SDK pins the version it supports.
- PGlite keeps a timer going while a database is open, so it runs on a thread of its own that the test process never waits for: a forgotten `ps.close()` can't keep the run alive.
- `ctx.db` is node-postgres's Drizzle handle, so a plugin with data needs `pg` installed for its tests too; like PGlite and `drizzle-orm`, it is an optional peer dependency of the SDK.
- Testing a data-fixing migration against rows saved before it (starting the data at an older migration) is not offered yet, and can be added later without breaking anything.
