# A document's access is its own table, checked inside Sight

A document's own rule (ADR 0036) is stored like a folder's (ADR 0038): an on/off `limited` column on `documents` (off by default) plus a `document_people` table with one row per document and membership (at most once per document) and a `level` from the same list as folders. "Limited" is the column, never "has rows", because an emptied list must stay limited to the Owner and Admins. Sight hides limited documents with one more condition inside the same query, next to the hidden-folders filter: for anyone but the Owner and Admins, a document that is limited and has no row for their membership is left out. We chose a condition in the query over working out a per-request set of hidden document ids, because that set can run to thousands where hidden folders stay in the hundreds, and nothing stored can go stale.

## Considered Options

- **One access table shared by folders and documents**: every row needs two "points at" columns with one always empty, and the database can't clear rows when either side goes away.
- **A per-request list of hidden document ids**: exact, but grows with the number of limited documents a person isn't on, and every query would carry it.

## Consequences

- The condition lives inside the Sight-taking helpers (`documentInUse`, `inUse`), so lists, folder views, search, snippets, counts, the duplicate finder and the trash get it without callers changing. Single-document actions (preview, download, edit, delete) read the person's one row; their level is the lowest of role, folder level and document level.
- The search provider's input gains the person's membership (empty for the Owner and Admins) next to `hiddenFolderIds`; the PostgreSQL provider applies the same condition inside its query, so pages are never shortened. An outside search engine would have to index each limited document's people itself; that is left for when one exists.
- Rows point at the document and the membership: deleting a document for good or removing someone from the organization clears them; a deactivated membership keeps its rows (capped like folder levels, ADR 0031) and gets them back on reactivation. Trashing, restoring and moving never change the column or rows by themselves; only the trimming in ADR 0036 does.
- Indexes: the primary key (document, membership) serves the per-row check and the panel's list; a second index on (membership) serves trimming someone off documents when they lose a folder and the cleanup when a membership goes. The existing `documents` indexes stay as they are; the check only probes the key for limited documents.
