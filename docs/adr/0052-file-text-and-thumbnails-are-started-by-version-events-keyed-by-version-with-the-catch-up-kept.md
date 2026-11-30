# File text and thumbnails are started by version events, keyed by version, with the catch-up kept

The `thumbnail` and `search-text` handlers start work only on `document.created` (for its first version) and `version.created` (a new version, or an old one restored). No other event starts work, because only these two bring a new file. The upload and new-version code no longer queues these jobs itself. Each handler looks up the version named by the event. If the version is gone, the event is done. If its type gets no thumbnail or file text, the event is done with nothing queued. Otherwise the job is queued, even if the document is already in the trash, because the trash keeps both.

The queued job keeps today's id, `thumbnail-<versionId>` or `text-<versionId>`, not `<handler>-<eventId>` (this corrects ADR 0042). The 15-minute catch-up queues by version too, so one id stops a version from ever being queued twice, whether the work comes from the event, from the catch-up or from a job left in the queue across an upgrade. A heavy job's id is whatever keeps its work from repeating. For these two handlers that is the version.

## Considered Options

- **Job id per event**: the event and the catch-up could each queue the same version, so it would be read twice and two writes would race.
- **Remove the catch-up, or run it only at start-up**: events miss documents stored before events existed, hand-overs set aside after 5 failed tries, and jobs dropped after failing for a passing reason. The catch-up already finds exactly these versions.
- **Copy a restored version's thumbnail and file text from the old version**: saves a little background work, but adds a second path and needs special handling for a failure saved on the old version.

## Consequences

- A restored version is read again and gets its own thumbnail, as before.
- Event jobs count as fresh uploads (no priority), so after the worker was down its backlog still goes ahead of the catch-up's (priority 10).
- The catch-up stays as it is: once at start-up, then every 15 minutes, at most 500 jobs a run.
- Work now starts a moment after the commit: at once on the `NOTIFY` wake-up, at most 30 seconds later through the backstop check.
