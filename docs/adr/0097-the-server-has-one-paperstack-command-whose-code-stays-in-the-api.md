# The server has one paperstack command, whose code stays in the api

Every command whoever runs the server types inside the api container is `paperstack`: the plugin commands and first-run setup (ADR 0087), plus the two rescue commands, renamed `paperstack reset-password <email>` and `paperstack reencrypt-secrets` and kept flat, with no group word in front; only `plugin` groups its actions. `paperstack-admin` stays as an alias that runs the same thing after one line on the error output saying it is now called `paperstack`, and is removed in v1.0, so scripts and copied instructions keep working through the 0.x releases. (Changed by ADR 0148: since no one used it before the first public release, the alias is removed before that release.) The image carries a small `/usr/local/bin/paperstack` wrapper (and the alias); the worker shares the image and so has it too, where the plugin and setup commands refuse as they do with the api stopped, pointing to `docker compose exec api`.

The code stays in `apps/api` (in `src/cli/`, formerly `src/admin/`), not in an `apps/cli` package as first planned. The rescue commands run the api's own settings and database code, and the plugin commands are a small client of the api's local-only door, so both belong to the api's code and image; a separate package would only add a build and copy step. Nothing is set aside for `paperstack dev`, which lives in its own npm package on the laptop (ADR 0094), or for plugin dependency checks, which reach the command through the shared lifecycle (ADR 0087).

## Considered Options

- **`paperstack` next to `paperstack-admin`**: no rename, but two names for the same kind of server command, and people must remember which does what.
- **Grouped rescue commands** (`paperstack user reset-password`, `paperstack secrets reencrypt`): tidier on paper, but longer to type for a locked-out owner, and the groups would each hold one action.
- **An `apps/cli` package**: matches the first plan, but it would have to be built into the api image and import the api's code anyway.

## Consequences

- README, the forgot-password page hint, the smoke test, `.env.example`, `docs/security-checks.md` and the tests switch to the new name; the upgrade steps say `paperstack-admin` is now `paperstack` and the old name works until v1.0, and the smoke test checks the alias while it exists.
