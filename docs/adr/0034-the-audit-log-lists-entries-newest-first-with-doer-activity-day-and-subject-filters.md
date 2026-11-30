# The audit log lists entries newest first, with doer, activity, day and subject filters

Owners and admins read the audit log at `GET /api/v1/audit-entries`, which needs the `audit.view` role action; members and viewers get the usual `403 not_allowed`. The list is always newest first (by when it happened, then by id) and pages with a cursor like every other list (see the ADR on cursor paging): `{ items, nextCursor }`, `limit` 50 by default and at most 100, filters kept out of the cursor. It never returns a total.

Filters, which all must match when several are given:

- `doer`: one value, a user id, `me`, `system` or `not_signed_in`.
- `activity`: repeated once per stored activity name (such as `document.trashed`); an entry matches any of them. An unknown name is `400 validation_failed`. The web's menu groups activities by area and ticking a group sends each of its names.
- `from` / `to`: plain days, both included, either optional, read in the viewer's time zone sent as `tz` (UTC when missing), as the documents filters do. `from` after `to` is a `400`.
- `subject`: one id of any kind, matching the entry's main subject only. A folder does not take in the documents inside it. The id is not checked for existence, so something deleted for good can still be looked up. A malformed id is a `400`.
- `causedBy`: an entry id, listing the entries a bulk action started (for example the documents "emptied the trash" deleted for good). These are always listed, never folded.

## Folding bulk work

An entry started by another one (it has a `causedBy`) is left out of the list only when the entry that started it is also in the list, under the same filters; it then sits folded under that entry. When the starter is not in the list, the started entry shows as a normal row with its "Part of" link. So filtering by a document still shows "deleted for good" from an emptied trash, and filtering by "deleted a document for good" still shows every such entry. The starter has the same doer and moment as the entries it started, so the check is one lookup by id. There is no switch to turn folding off; `?causedBy=` lists the started entries.

Each starting entry saves how many entries it started, `startedCount` (0 for an entry that started nothing), written with it: entries never change, and bulk work knows how many documents it will touch before it writes. Starting entries are `trash.emptied`, `folder.deleted`, `document.tags_changed_in_bulk` (changed tags on several documents, written only when the request covers more than one document; details list the tags added and taken off) and `trash.cleaned_up` (the daily 30-day clean-up by System, written only when a run deletes something). The two trash starters and the bulk tag starter have the organization as their main subject.

The web opens a fold right under its row, 50 at a time through `?causedBy=`, with its own "Show more (N left)". The details panel's "Show the N entries this started" sets a `causedBy` filter on the table, like the other jump buttons, so it works when the starter isn't on screen.

`GET /api/v1/audit-entries/:id` returns one entry, so a link can open it even when it isn't on the first page.

Each item holds `id`, `happenedAt`, `activity`, `doer { kind, userId, name, email }`, `subject { kind, id, name }`, `details`, `causedBy`, `startedCount`, `ip`, the raw `userAgent`, and `browser` and `os` worked out by the api the same way the sessions list does. The web's person menu reuses `GET /api/v1/users?deactivated=include&q=` (deactivated people marked) plus fixed "System" and "Not signed in" choices; it shows current names, while entries keep the names they had at the time.

## Considered Options

- **Several people in one filter (`?doer=a,b`)**: rarely needed ("what did Sara do?" is the real question), and one doer matches the index the log already has.
- **A total count**: counting gets slower as the log grows, and cursor lists never return totals.
- **A folder filter that takes in the documents inside it**: needs a walk through the folder tree on every request; filtering by a document already shows its whole story.
- **Checking that a subject id exists**: would hide the entries of anything deleted for good, which are the ones most often looked for.
- **Other sort orders**: a log is read from the newest down, and newest first is the measured fast path.
- **Always leaving out started entries unless `causedBy` is sent**: a document's own history and an activity filter would miss everything done to it in bulk.
- **No folding in the api, grouping in the web**: a page of 50 could be all one emptied trash, and the web can't group what it hasn't loaded.
- **Counting started entries on each read**: up to 50 counts per page, one walking thousands of rows, for a number known when the bulk work is written.
- **`/api/v1/audit-log` as the address**: every other list is named after what it returns.

## Consequences

- The address and its parameters are part of the public REST API, so changing them later is a breaking change.
- Any later filter (several doers, a folder with its contents) is an addition, not a change.
