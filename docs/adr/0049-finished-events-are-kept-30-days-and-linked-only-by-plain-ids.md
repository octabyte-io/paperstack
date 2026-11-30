# Finished events are kept 30 days and linked only by plain ids

An event is finished once every handler has marked it done or failed (ADR 0042). A finished event is kept for a fixed 30 days and then deleted, with its done marks; there is no setting. An event some handler is still waiting on or retrying is never deleted, however old, so a worker that was down for months still delivers everything. A handler removed from the worker no longer counts as waiting: the worker drops its open marks when it starts, so their events finish and are swept 30 days later (ADR 0051). Events are for code to react to and for recent troubleshooting; the audit entry stays the lasting record (ADR 0030), so events don't need to live as long. Failed events follow the same 30 days: the warning is already in the server log, and nothing retries them by hand in v0.8.

The event holds its audit entry's id and its document's id as plain values, never as database links. Deleting an entry through `AUDIT_LOG_KEEP_DAYS`, or a document for good, never touches its events, and deleting an event never touches either. A handler that finds its document already gone counts the event as done.

The clean-up is a daily sweep in the api, built like the audit, trash and session sweeps: once at start, then once a day, deleting in batches of 10,000 and writing the count to the server log, never to the audit log.

## Considered Options

- **Keep events as long as their audit entry (forever by default)**: one rule fewer, but the table grows forever for a record the entry already keeps.
- **An install setting such as `EVENTS_KEEP_DAYS`**: easy to add later if anyone asks; not worth a setting before then.
- **Database links to the entry or document**: either a delete would remove events still waiting to be delivered, or the guarded audit table would have to update or check other rows.
- **A repeating job in the worker queue**: depends on Valkey being up, turned down for the audit sweep already (ADR 0030).

## Consequences

- An audit entry outlives its event. The details panel works out from the code's list of which activities send which events whether the entry sent one; when it did and the event is gone, the panel says the event is no longer kept (kept 30 days after delivery). An entry whose activity sends no event shows no event section.
- An event can outlive its audit entry when `AUDIT_LOG_KEEP_DAYS` is short and delivery is late; it still holds the old entry's id.
