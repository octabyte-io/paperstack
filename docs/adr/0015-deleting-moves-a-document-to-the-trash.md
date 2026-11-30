# Deleting moves a document to the trash

Deleting a document never erases it straight away: it moves to the organization's one shared trash, from which it can be restored exactly as it was for 30 days, after which it is deleted for good. PaperStack holds papers people cannot get back elsewhere, every document app we compared (Paperless-ngx, Google Drive, Nextcloud, SharePoint) has a trash kept 30 days or more, and a trash added later could not bring back anything already erased; on a self-hosted install the only other way back is restoring a whole-server backup, which also rolls back everyone else's work.

The document row gets a nullable `deleted_at` and `deleted_by` (empty means in use; both are cleared on restore). Unlike deactivation (see the ADR on deactivation living on the membership), "deleted by" is stored because the trash screen shows it; it is the current state, not a history, and the audit log stays separate. A document in the trash behaves as if it did not exist everywhere outside the trash: it leaves the list, and its details and download answer "not found" until it is restored.

The trash empties itself without the v0.5 job queue: a once-a-day sweep inside the api, like the session sweep, deletes for good every document that has been in the trash 30 days. The 30 days is fixed, with no setting, until someone needs one.

Deleting for good removes the document and all its versions from the database first, then deletes each version's stored file. If a file delete fails, it is only logged: the database change is not undone and the user sees no error. A leftover file harms nobody, while a row pointing at a missing file would be a document whose download always fails.

## Considered Options

- **Gone for good at once, trash later**: less to build now, but every mistaken delete before the trash arrives is lost for good.
- **A private trash per person**: documents belong to the organization, so a colleague must be able to find and restore what someone else deleted.
- **Files first, then the database**: a failure leaves a document that is listed but cannot be downloaded.
- **A setting for the 30 days**: easy to add later without any data change, so left out until asked for.

## Consequences

- Every query for documents in use filters on `deleted_at is null`; the documents list index should match that.
- Stored files of documents deleted for good may be left behind when storage fails; cleaning them up waits until it is needed.
