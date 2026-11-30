# A plugin job is a list of items, each tried on its own, with runs kept in PostgreSQL for 30 days

A plugin job is named in the manifest's `jobs` list (`key` and `label`, at most 20) and given code in the plugin's `definePlugin({ jobs })`. Its code has an optional listing step, `items(input)`, which returns plain string ids (duplicates dropped) that are saved before any item runs, and an item step, `run(item, input)`, called once per job item; a job with no listing step is a run with one item. Each item, and the listing step, gets the same rule as plugin event handlers (ADR 0067): 5 tries with waits doubling from 30 seconds, unless the plugin throws the SDK's `ItemFailed`, which fails the item at once. A failed item never stops the others, and a restart skips items already done. Runs, their counts and their failed items (id and an error cut to 500 characters) live in PostgreSQL; BullMQ only carries the work (ADR 0042, ADR 0052). A run is waiting, running, finished, finished with failures (any item failed), failed (no items ran: the listing step failed or the code has no such job) or stopped; the last four are final, and final runs are deleted 30 days after they end.

We chose items over one long run because a restart must resume where it left off and one broken document must not sink the rest, and because "312 of 500" then comes for free. We chose PostgreSQL over BullMQ's own job records because a queue flush or a dropped job would lose the history the plugin's page shows.

## Considered Options

- **One long BullMQ job with its own progress report** (Backstage's shape): a restart starts over, and one bad document fails everything or must be caught by every plugin author.
- **Plugin-set tries and waits in the manifest**: two rule sets to explain and test, for no need yet.
- **Keep every successful item too**: one row per document per run, read by nobody; a count is enough.

## Consequences

- `ctx.jobs.start(job, input, { key })` returns the run's id at once. It works only from an event handler, a plugin command or the `onEnable` hook (the plugin is off during `onInstall` and being turned off during `onDisable`), never from inside a job. Input is plain JSON of at most 64 KB.
- An item step may add items to its own run with `ctx.items.add(ids)`, for work it finds too long for one item (OCR reads a long file one page per item): they go right after the item adding them, in order, ids the run already has are dropped, and they count, run, stop and are retried like listed items. The run's cap of items holds for them too: an add past it throws, as does an add from a listing step (which returns its items) or from a run no longer running. This keeps "split slow work into more items" (ADR 0080) open to a list action, whose items are given and whose listing step never runs (ADR 0110), without letting a job start other runs. Each added item remembers the item the run started with that it stems from, so a list action's report still counts the selected documents: one is done once it and everything it added are, and failed when any of them failed.
- Many runs of one job may wait or run at once. A `key` makes a start return the run already waiting or running with that key in that organization instead of making a new one; a plugin command always starts with its own command key.
- A command naming a job not in `jobs`, or a duplicate job key, makes the manifest "Can't be read" (ADR 0069). A listed job the code does not provide fails each run at its start; the plugin still loads.
- Per-try time limits and how many items run at once are decided apart from this; what disable, upgrade and uninstall do to runs is in "Turning a plugin off stops its job runs for good, and a new version carries them on" (ADR 0079).
