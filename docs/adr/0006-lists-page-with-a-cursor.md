# API lists page with a cursor and come wrapped

Every api endpoint that returns a list answers with an object, `{ items, nextCursor }`, never a bare array, and pages with an opaque cursor: the client sends back `?cursor=<nextCursor>` for the next batch and an optional `?limit=` (default 50, maximum 100); `nextCursor` is `null` on the last page. There are no page numbers and no total count. The first list, `GET /api/v1/documents`, sorts newest first (`createdAt`, then `id` to break ties). The REST API is public from v0.1, so changing the list shape or the paging style later would break every script and integration built on it. A cursor keeps paging fast however large an install grows, and stays correct while teammates upload: no row is shown twice and none is skipped. The wrapper object leaves room to add fields such as `total` without a breaking change.

## Considered Options

- **Page numbers (`?page=3`)**: easy to jump to a page, but each new upload shifts every row, so rows repeat or vanish between pages, and deep pages get slower as the database skips more rows.
- **No paging, return everything**: fine for 20 documents, unusable at 20,000, and adding paging later is a breaking change.
- **A total count in every response**: has to count every matching row on each request, which gets slow once filters and search arrive; nothing needs it yet.

## Consequences

- A cursor encodes the sort position, so when a list gains client-chosen sort orders (v0.3 and later) the cursor must also record which order it belongs to. An invalid or tampered cursor is `400 validation_failed` on the `cursor` field.
- Filters (such as by folder or by tags) don't go in the cursor while a list has one fixed order: a cursor sent with a different filter carries on from the same point under the new filter, which stays correct because the order hasn't changed.
- Each sorted list needs an index that matches its order (for documents: organization, created at newest first, id).
