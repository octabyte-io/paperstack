# A plugin is a handler that hears only events saved while it is on, that plugins may see, and that it did not cause

Each plugin in the plugins folder whose manifest lists events joins the worker's hand-kept handler list at start-up as `plugin:<plugin-name>`, in the same shape as the built-in handlers, whether it is on or off (ADR 0051, ADR 0064). The list never changes while the worker runs. Instead, when the worker reads a new event it makes a done mark for a plugin only when all of these hold:

- the plugin was on in the event's organization when the event was saved,
- the event is marked as one plugins may see,
- the plugin's scopes cover that event (ADR 0063),
- and the plugin did not cause the event (its doer is not that plugin).

Delivery then follows the existing rules unchanged: order per document, 5 tries with waits doubling from 30 seconds, a 30-second limit per try, set aside for that plugin only after the last try (ADR 0042, ADR 0051).

We chose a start-up list with a per-event on/off check over changing the list as plugins are turned on and off, because turning a plugin on or off must not need a restart and the delivery code stays as it is. We chose dropping events over keeping them while a plugin is off, because "only while enabled" says so, the plugin's token stops working the moment it is turned off, and a week's backlog arriving at once on re-enable would surprise the admin.

## Consequences

- Turning a plugin off or uninstalling it drops every mark of it that is still waiting or trying again, in the same step; a try already running finishes. The marks read as `dropped`, like a removed handler's. Turning it on again never revives them: it gets only events saved from then on, as it does the first time it is turned on. There is no replay of the past.
- Whether plugins may see an event is judged once, when the event is saved, right after the change, and stored on the event as one yes/no shared by every plugin (ADR 0061 gives every plugin the same sight). Events not about a folder or document are always "yes". A document moved into a limited folder is "no"; one moved out of it into an open folder is "yes". The worker never rebuilds past access.
- A plugin never hears its own work, so auto-tagging a document does not wake auto-tag again. Two plugins undoing each other's work can still go back and forth; that is left to plugin authors.
- A plugin lists exact event names only and never a version. It gets each event in the version it was saved in, and the SDK's types cover every version of a name. Whether a plugin is too old for this PaperStack is the manifest's compatibility check, not a per-event one.
- Plugin names follow the handler naming rule (lowercase letters and dashes), so `plugin:<plugin-name>` is always a valid handler name. A plugin removed from the folder is a removed handler: its open marks are dropped at the next start-up (ADR 0051's amendment).
- The audit entry's event panel shows a plugin's handler by the plugin's display name ("Auto-tag by file type"), not `plugin:auto-tag`.

## Considered Options

- **Adding and removing plugin handlers from the list while the worker runs**: needs the delivery code to change and races with marks being made; the on/off check per event does the same with no new moving part.
- **Keeping events while a plugin is off and delivering them when it is on again**: a plugin turned off for a week would wake to hundreds of old events, made with a token that was not valid when they happened.
- **Checking sight at delivery**: the thing may be gone for good or its access changed since, so the answer would be wrong or impossible; judging at save time is exact.
- **Delivering a plugin's own events to it**: every plugin author would have to write the same "was this me?" check, and forgetting it loops.
- **Plugin-only delivery rules** (more tries, longer limit): two rule sets to explain and test, for no need yet.

## Amendment: after 1.0 a plugin may name a version

From 1.0 a manifest entry may name a version (`"document.moved@2"`); a bare name means the version sent at 1.0, and the plugin gets only that version (see "After 1.0 every sent event version is kept until 2.0, and each plugin names the version it wants").
