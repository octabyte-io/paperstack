# The worker is a second way of starting the api and talks to the database and storage directly

Background jobs (thumbnails first; text extraction, events and OCR later) run in a `worker` container. The container is new, but its code is not a new app: it lives in `apps/api` as a second start command, like the admin command (`apps/api/src/admin/main.ts`), and the worker container runs the api's image with that command. The worker reads and writes PostgreSQL and storage itself, using the api's own Drizzle tables, storage setup, settings and logging. It never calls the api. A job carries only ids (for a thumbnail, the version id). The worker loads the row it needs, saves its result under a fresh storage key, and then records the result with a guarded update. If that row is gone (for example, the document was deleted for good meanwhile), the worker deletes the file it just saved, so neither order leaves an orphan.

## Considered Options

- **A separate `apps/worker` app**: a clean boundary and a smaller image per container, but the Drizzle tables and the storage setup would first have to move into a shared package, and settings, logging and health code would be duplicated or moved too.
- **The worker calls private api addresses**: one writer to the database, but it needs an internal address to secure and keep off the public api, and every file goes through the api twice.

## Consequences

- The api image also carries the converters the worker needs (Poppler, the bundled font). The api never runs them.
- The worker and the api must be deployed at the same version, since they share one schema. One image makes this automatic.
- The image can be split later if it grows too large. The start command stays the seam.
