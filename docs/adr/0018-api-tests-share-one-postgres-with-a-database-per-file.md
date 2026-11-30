# api tests share one Postgres, with a database per test file

The api tests used to start a Postgres container for every test file that needed a database (about half of them). That kept every file on a clean, real database, but each `pnpm check` started and stopped dozens of containers: slow on a quiet machine, and on a busy one files failed at setup on health check or hook timeouts with nothing wrong in the code, and dead test containers piled up in Docker. Now a Vitest global setup (`apps/api/src/testing/postgres.ts`) starts one Postgres 18 container for the whole run, migrates a template database once, and hands its address to the test files. `startTestDatabase()` makes a new database copied from that template (`create database ... template ...`, which takes milliseconds), and its `stop()` drops it again. So every test file still has a real database no other file can see, without paying for a container.

Tests of migrating and upgrading (`database/migrate.test.ts`, `upgrade.test.ts`, `tables.test.ts`) and the settings test that checks bad settings migrate nothing call `startEmptyTestDatabase()` instead, copied from Postgres's own empty `template0`, so the api's boot really runs (or skips) every migration. `stop()` drops with `force`, cutting off connections still open; the readiness test uses that to take its database away under a running api, so no test file needs a container of its own.

## Considered Options

- **Keep a container per file**: the simplest isolation, but the cost above grows with every new test file.
- **One shared database, each test cleaning up after itself** (truncating or rolling back): fastest, but a forgotten cleanup lets one file's rows leak into another's tests.
- **Fewer parallel test workers**: less load, but slower on a quiet machine and the containers are still there.

## Consequences

- The shared Postgres runs with `fsync=off` and a high `max_connections`: data never has to outlive the run, and many test apis keep pools open on it at once.
- A test that needs Postgres itself to stop or misbehave (not just its database) would have to start its own container; none does today.
