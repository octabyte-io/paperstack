# Knock-on changes send one event per thing, through started entries

ADR 0047's bulk rule holds in every area, not just documents. When one change alters many things, each thing that really changes gets its own audit entry, started by the change's entry (`causedBy`), and that entry sends that thing's own event. The cause sends its own normal event too, because it is a change itself (`folder.deleted`, `field.deleted`, `folder.moved`). There is never a separate "bulk" event. A script finds the cause by following the event's `auditEntryId` to that entry's `causedBy`. An event is still sent exactly when an entry is written, so the three knock-ons that used to write no entry now write started ones:

- **Deleting a folder** writes one started `folder.deleted` for each folder inside it at any depth. Each sends its own `folder.deleted` event, next to the `document.trashed` for each document it trashes. Access on those folders goes with them and sends nothing.
- **Deleting a field** writes one started `option.deleted` for each of its options. Each sends `option.deleted` with its `fieldId`. Documents still send nothing for the values taken off them (ADR 0047).
- **Moving a folder, or changing who can use one,** writes a started `document.person_removed` for each person taken off a limited document inside it. Each sends `document.access_changed` with `change: person_removed`, the `userId`, and `level` going from what they had to empty, just as the people taken off folders already send `folder.access_changed`.

Things that don't change themselves send nothing. Documents and folders inside a moved folder send no `document.moved` or `folder.moved`, since their own folder is the same. Deactivating or reactivating a membership sends only `membership.deactivated` or `membership.reactivated`: the person stays on every folder and document list, and their sessions ending is private. A document already in the Trash whose folder is deleted quietly loses its folder link and sends nothing; `document.restored` says where it lands if it comes back.

The audit log folds started entries under the entry that started them, so the extra entries add no clutter for people reading it.

## Considered Options

- **Only the cause's event, the knock-ons left for scripts to work out**: fewer events, but a script copying the folder tree, a field's options or a document's access list would have to rebuild every rule (cascades, trimming) itself and would silently go wrong when those rules change.
- **Events without audit entries for the knock-ons**: breaks the rule that an event is sent exactly when an entry is written (ADR 0041), and the audit log would miss changes that scripts were told about.
- **Moves and access events for everything inside a moved folder or a deactivated membership**: claims changes that didn't happen in the data, and one click could flood the event line.
