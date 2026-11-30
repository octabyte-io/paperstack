# Every activity says which event it sends, and the recording walk proves every catalogued event is sent

ADR 0041 has each event say which activity sends it. We turn that round: one list in the api is keyed by every activity and gives the event name it sends, or "none", and the code does not build while an activity is missing from it, so every new change decides on purpose whether it sends an event. The list names the event only, never a version: the recorder always sends the newest version that has a shape, and every older version counts as "no longer sent" without a hand-kept mark. The catalogue's "sent by" line for each event is generated from the same list, so the docs cannot name a wrong trigger; only the one-sentence meaning stays hand-written and is checked in review.

The recording walk proves it. Call by call it checks the events saved next to the entries (exactly the events the list names, newest version, fitting the shape, none when refused). When the walk ends, it fails, naming each one, unless every event name still sent was seen at least once and every activity the list says sends an event was written at least once. There is no exception list: an event only a background job could send needs a walk step or a job test feeding the same check. Nothing is sent without a catalogue entry already: the event name's type comes from the shapes, the recorder refuses an event with no shape, and `pnpm check` fails while the committed catalogue file is out of date. The walk runs in `pnpm check`, so in the release workflow too; it is not a separate release step and not the demo.

## Considered Options

- **Each event lists its activities (ADR 0041's direction)**: a new activity left out of every event's list is silently "sends none", which is how a change to something shared would go quiet.
- **A "no longer sent" mark set by hand on old versions**: it can drift from what the recorder really sends.
- **An exception list for events the walk never sees**: the catalogue could promise an event nothing sends, and the list only grows.
- **A separate script in the release step**: the walk already makes every change both allowed and refused, and running it in `pnpm check` catches the gap before a push, not at release.
