# Each plugin has its own queue with fixed limits, and its runs take turns

Each plugin's job items go through a BullMQ queue of their own, `plugin-<name>` (BullMQ refuses `:`, so ADR 0051's `plugin:<name>` is mapped). It is never shared with thumbnails, file texts or event delivery, so core work keeps its own queues and slots whatever a plugin does. One plugin's queue serves every organization on the server, first come first served. A run does not push all its items at once: its list stays in PostgreSQL (ADR 0075) and it keeps one item in the queue at a time, adding the next when that one ends, so the runs of one plugin take turns item by item and a one-item run never waits behind a 10,000-item one.

The limits are fixed by PaperStack. Neither the manifest nor an organization's admin can change them. The one exception is the server setting `PLUGIN_JOB_CONCURRENCY`, which works like `THUMBNAIL_CONCURRENCY`:

- **At once:** at most `PLUGIN_JOB_CONCURRENCY` items of one plugin run at once (default 2), counted across all workers and all its runs (BullMQ's per-queue cap). Plugin event handlers keep their own delivery rules (ADR 0067).
- **Time per try:** 30 seconds for an item, the same as a plugin event handler, and 5 minutes for the listing step. At the limit the code's `ctx.signal` is aborted, the try counts as failed (and is retried by the usual rule), its slot is freed and a late result is ignored. If the code has not stopped 10 seconds later, the worker restarts the plugin's process. Any other try running in that process then counts as failed and is retried.
- **Items per run:** a listing step may return at most 100,000 items. More makes the run **failed** with "Too many items (most is 100,000)".
- **Runs waiting:** a plugin may have at most 1,000 runs waiting or running in one organization. Past that, `ctx.jobs.start` throws "Too many runs waiting". From an event handler that is an ordinary handler failure, so the event is tried again later, which slows the plugin down by itself. From a plugin command the click is refused with the reason. A start whose `key` matches an existing run returns that run and never counts against the cap.
- **No rate limit:** there is no "items per minute" cap; the cap on items at once is the only throttle.

We chose one queue per plugin because open-source BullMQ offers fairness only that way (groups are Pro-only). We chose fixed limits with one operator setting because the person who runs the machine, not the plugin author, decides how much it may use, and that matches how core work is tuned already. We kept the handler's 30-second limit because one rule set is easier to explain, and small items are what make restarts and progress work. The process restart is there because a plugin that ignores the abort signal could otherwise run far more than its cap.

## Considered Options

- **One shared plugin queue** (or sharing core queues): one busy plugin would hold up every other plugin, or thumbnails.
- **All of a run's items queued at once**: simplest, but a small run waits behind a huge one and Valkey holds every item.
- **Limits set in the manifest or by the admin**: a plugin author could ask for more than the machine can give, and there would be more rules to explain and test, with no need for them yet.
- **Longer or per-job time limits**: slow work should be split into more items instead.
- **Freeing the slot without a restart**: a plugin that ignores the signal would keep eating CPU beyond its cap.
- **A per-minute rate limit**: one more number with no need for it on self-hosted; it can be added for Cloud.
- **Fair turns between organizations inside one plugin**: self-hosted servers almost always have one organization; left for Cloud.

## Consequences

- A bulk upload that starts more than 1,000 runs at once delays the extra starts through handler retries. They are lost only if the backlog lasts past the handler's 5 tries.
- A slow try can cost the tries running beside it in the same process one attempt each.
- The worker gains one setting, `PLUGIN_JOB_CONCURRENCY`.
