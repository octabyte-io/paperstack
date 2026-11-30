# A document's tags change one at a time, never by replacing the list

The REST API adds a tag to one document with `PUT /api/v1/documents/:id/tags/:tagId` and removes it with `DELETE` on the same address; there is no call that sets a document's whole tag list, and `tagIds` is not a field of the document `PATCH`. Two people often tag the same document at once, and a "set the list" call silently drops whatever a colleague added after the caller loaded the page: Sara adds "Paid" while Tom's list, sent without it, wipes it out. One-tag calls touch only their own link, so concurrent changes never overwrite each other, with no version check. Both calls are idempotent (adding a tag already there or removing one that isn't is fine) and answer with the whole document, so the screen picks up a colleague's tags. Because the API is public, adding a replace call later is easy but taking one away would break scripts, so we start without it.

Tag names are unique per organization ignoring case, enforced by a unique index on (organization, lower-case name) rather than only in code, so two people creating "Invoice" and "invoice" at the same moment can never both succeed; the loser gets `409 tag_name_taken` carrying the existing tag, so a client can use it instead.

## Considered Options

- **Replace the whole list** (`PUT /documents/:id/tags` with every tag): one call for the picker, but it loses concurrent changes unless every caller sends a version check.
- **`tagIds` in the document `PATCH`**: the same lost-update problem, and it mixes `documents.edit` content changes with organizing.
- **Uniqueness checked only in code**: a race lets near-twins in, and cleaning them up later means merging tags.

## Consequences

- Bulk tagging adds and removes tags across documents with the same add/remove semantics, never a replace.
- The 50-tags-per-document cap is checked with the document row briefly locked, so two concurrent adds cannot pass it.
