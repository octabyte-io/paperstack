# An event holds ids and what changed, with a version per event name

Every event has the same envelope: its `id`, `name` (such as `document.created`), `version`, `happenedAt` (the same moment as its audit entry), `organizationId`, `doer` (its kind, plus the user id when it is a person), `subject` (its kind and id) and `auditEntryId` (may be empty). There is no `source`, since every event comes from PaperStack, and no group id: bulk work is already tied together through its entries' `causedBy`, and entries are kept forever.

An event's data holds ids only, never names: a handler that needs a name looks it up as it is now, and the audit entry stays the one place that remembers names as they were. A change carries `changes` with only what changed, each as `{ from, to }` in ids and short values (a renamed title, a field value, a folder), and tags as `added` and `removed` ids. A number field's value travels as its exact decimal text (`"12.50"`), as the API answers it, never as a JSON number, so no reader loses precision or trailing zeros to floating point. A created or deleted event carries no `changes`.

The version is a whole number per event name, in its own field, starting at 1; it is never part of the name and never one version for the whole API. A stored event is never rewritten, so an old event keeps its old version. Each name and version has one shape written in code, the recorder checks an event against it before saving, and the event catalogue publishes those same shapes. An event's data holds no long text (never file text, file contents or notes) and is at most 16 KB; an event that breaks its shape or the limit fails the change, as a failed audit entry does.

## Considered Options

- **A snapshot of the document as it was, names included** (Stripe's classic events): more complete, but it repeats the audit entry, makes every catalogue shape far bigger, and turns any change in what the snapshot holds into a new version; our handlers read the current document anyway, and delivery may run twice, so reading fresh is safer than trusting a copy.
- **New values only, no `from`**: smaller, but a handler could not tell what an amount went up from without its own history.
- **The version in the name (`document.moved.v2`) or one version for the whole API**: a name in the version breaks code that filters on the name; one API-wide version bumps every event for one event's change.
- **No size limit**: a single mistake (file text in an event) would bloat the table every worker reads through.
