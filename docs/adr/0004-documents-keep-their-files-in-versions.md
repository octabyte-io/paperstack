# Documents keep their files in versions from day one

A document row holds only what is true of the document as a whole (organization, name, uploader, timestamps). Everything about the stored file (storage key, MIME type, size in bytes, SHA-256 checksum, who saved it and when) lives on a `document_versions` row, even though v0.1 only ever creates version 1 and the versions feature (new versions, history, restore) is v0.5. v0.1 is a public release, so self-hosters' databases will already hold documents; moving file facts off the document row into a new table later would be a data migration on every install, while adding screens on top of an existing table is not.

The current version is the one with the highest `version_number` (unique per document, starting at 1); there is no "current version" pointer on the document. Restoring an old version (v0.5) therefore creates a new version that refers to a copy of the old file, so history only ever grows. The SHA-256 is computed while the upload streams in and is required from the first upload, because filling it in later means re-reading every stored file, and duplicate detection and integrity checks depend on it.

An upload writes the file to storage first, then inserts the document and its first version in one transaction; if the insert fails, the stored file is deleted. A half-finished upload never appears as a row, so documents have no status column until processing (OCR, scanning) gives them a real lifecycle.

## Considered Options

- **File facts on the document row until v0.5**: simpler for one version, but turns v0.5 into a migration of real install data.
- **A current-version pointer on the document**: restore becomes a pointer move, but the two tables reference each other, which makes inserting the first upload awkward and adds a value to keep in sync.
- **An uploading/available status**: lets a row exist before its file, but nothing in v0.1 would ever show anything but "available", and orphan rows would need cleanup.

## Consequences

- Every read of a document's type, size or file joins its highest-numbered version.
- `document_versions` carries its own required `organization_id`, like every organization-owned table (ADR 0002).
- `storage_key` is unique across the install, so no two versions ever share a stored file; a v0.5 restore copies the file under a new key.
