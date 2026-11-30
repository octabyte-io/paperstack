# Each audit entry may send one event, saved by the same recorder

Events are saved by the audit recorder, in the same call that saves the audit entries: an entry may carry one event next to its activity, and the recorder saves both in the change's transaction, so no service can save one without the other. An entry sends no event (a sign-in, a download) or exactly one, never several; bulk work sends one event per document through the entries it already starts. The event's row holds the id of the entry that sent it, and the audit entries gain nothing, so they stay unchangeable and still read right once an event is no longer kept. In v0.8 every event comes from an entry, so "no entry, nothing happens" covers events too and the worker, which writes no entries, sends none; the link to the entry may be empty, leaving room for events made by machines later, such as OCR finishing.

Event names are their own list, apart from activities: activities are worded for people reading the log (`document.uploaded`), events for code and the published catalogue (`document.created`), and each event says which activity sends it.

## Considered Options

- **A separate event recorder, called next to the audit call**: the same transaction, but a service could save an entry and forget its event, or the other way round.
- **The entry holds the event's id**: an empty column on every entry that sends nothing, and a link that points at nothing once the event is no longer kept.
- **Events reuse the activity's name**: one list fewer, but a change worded for people would rename an event code depends on, and a document made another way (an import) is still `document.created`.
