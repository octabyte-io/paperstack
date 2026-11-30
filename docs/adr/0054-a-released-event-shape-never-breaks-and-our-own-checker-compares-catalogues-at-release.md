# A released event shape never breaks, and our own checker compares catalogues at release

An event name and version, once released, is never broken: a script written for it keeps reading the events it was written for, including events stored before a change. Some changes are safe in the same version: a new field in the data or in `changes` (even one that is always filled in), a new event name, a new value in a list of values, and reworded descriptions. Readers are told to ignore fields and list values they don't know yet, which is what makes these safe. Anything else needs a new version, written next to the old one: removing or renaming a field, changing a field's type, a field that was always there becoming optional or possibly empty, removing a list value, or changing what a field means. A shape may change freely until its first release.

Before v1.0, from the release that adds a new version only that version is sent, with a line in the release notes under the heading for changes that may break scripts. The old shape stays in code and in the catalogue, marked "no longer sent", because stored events are never rewritten and handlers may still read them. The allowed-breaks file may only excuse no longer sending an event name at all (with its release-notes line); it never excuses a shape break, so a new version is the only way to change a released shape.

## Consequences

- A small checker of our own compares the committed event catalogue file (JSON Schema per name and version) at the last `v*` tag with this release's. It fails on a break, prints new list values as warnings, and skips with a notice when there is no earlier tag or that tag has no catalogue file, so the first release becomes the baseline.
- It shares with the `/api/v1` check (see the ADR on breaking `/api/v1` changes before 1.0) the release-workflow step right after `pnpm check` and before the images, one local `pnpm` command that runs both, and the no-baseline skip. It does not share oasdiff as the engine; the `/api/v1` check judges only `paths`, and events are judged by this checker alone.
- `pnpm check` fails while the committed catalogue file is out of date, so the file the checker compares always matches the shapes in code.
- Changing what a field means cannot be seen by the checker; review catches it.

## Considered Options

- **oasdiff for events too**: one tool for both checks, but oasdiff judges webhook payloads as request bodies, so a removed field (the commonest break for a reader) is only a warning.
- **Sending the old and new versions side by side**: scripts could move over at their own pace, but every change would send two events and handlers would have to pick one; left to be decided with plugins in v0.9 or at the v1.0 freeze.
- **Letting the allowed-breaks file excuse shape breaks, as for `/api/v1` before 1.0**: a stored event of the old shape would then no longer match any shape in the catalogue, and scripts would have no version to tell the two apart.

## Amendment: after 1.0

From 1.0 an old version is no longer replaced: it is sent next to the new one until 2.0, and nothing sent may stop in 1.x (see "After 1.0 every sent event version is kept until 2.0, and each plugin names the version it wants").
