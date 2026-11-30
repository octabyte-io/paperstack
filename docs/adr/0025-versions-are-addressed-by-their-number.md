# Versions are addressed by their number

A document's versions live under the document and are named in addresses by their version number (1, 2, 3...), never by a version id: `POST /api/v1/documents/{id}/versions` adds a version, `GET /api/v1/documents/{id}/versions` lists the history newest first (cursor paged, ADR 0006), and `GET /api/v1/documents/{id}/versions/{number}/download` downloads one. `GET /api/v1/documents/{id}/download` keeps meaning the current version, always. The number is what people see in the history ("Version 2"), is unique per document and never changes, so a second identifier would add nothing but a lookup; the storage key stays internal, and the version row's id appears in answers only as a document's current `versionId`, for plugins to match version events (ADR 0125). A malformed number answers `404 version_not_found` like an unknown one.

New numbers are handed out inside the insert transaction with the document row locked: the highest number plus one. Two people adding a version at once both succeed, numbered in the order they finish, and the lock also guards the document's own changes (file name extension, updated at and by) against a rename at the same moment. As for the first upload (ADR 0004), the file is stored first and deleted if the insert fails, including when the document went to the trash meanwhile.

## Considered Options

- **Address versions by id** (`/versions/{versionId}`): like every other resource, but a script must list the history to find "version 2", and links no longer read like what people see.
- **`?version=` on the existing download**: no new address, but it mixes "the current file" with "a fixed old file" on one route, and later per-version calls (preview) would each need the same parameter.
- **No lock, retry on the unique number**: no waiting, but a retry loop, and the document update still needs protecting from a concurrent rename.

## Consequences

- A version number is never reused or renumbered, even if deleting single versions is ever added; a gap is fine.
- Later per-version calls follow the same shape, for example a preview of an old version at `/versions/{number}/preview`.
- Adding a version waits briefly behind any other change holding the document row.
