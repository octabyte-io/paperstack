# Folders form a tree through a parent link

Folders live in a `folders` table: `id`, `organization_id`, `parent_id` (empty means the folder sits at the top), `name`, `created_by`, `created_at`, `updated_at`. Each folder stores only its parent; breadcrumbs and "everything under this folder" are found by following parent links with a recursive query (written with Drizzle's `sql`, which has no recursive CTE helper), and the sidebar reads all of an organization's folders in one plain select and builds the tree in code. Moving or renaming a folder changes one row. A document has a nullable `folder_id`; empty means it sits at the top. The api checks that a folder's parent and a document's folder belong to the same organization, as it already does for document versions.

Deleting follows the rule that deleting a folder removes it and every folder inside it at once (folders never go to the trash) and moves every document inside, at any depth, to the trash. In one transaction the api trashes the subtree's documents, then deletes the folder; `folders.parent_id` is `on delete cascade`, so the database removes the subfolders in the same step and can never leave a folder without its parent. `documents.folder_id` is `on delete set null`, so a trashed document keeps its folder and restores into it, or to the top once that folder is gone.

Names are trimmed and must be 1 to 255 characters, like document titles, with no `/` and no control characters, so breadcrumbs read unambiguously and a future folder download maps names to real folders. Two folders in the same parent may not share a name, ignoring case: a unique index on (`organization_id`, `parent_id`, `lower(name)`) with `NULLS NOT DISTINCT`, so the rule also holds at the top (without it Postgres treats every empty parent as different).

Folders nest at most 20 levels deep. A folder can never go inside itself or its own subfolders: on a move the api checks that the new parent is neither the folder nor below it, and a `check (parent_id <> id)` backs the direct case. Creating and moving a folder take a per-organization transaction advisory lock before checking, so two moves at once can't build a loop together and the depth check sees a settled tree. Moves are rare, so the brief wait costs nothing.

Indexes: the unique-name index above also finds a folder's subfolders; documents get an index on (`organization_id`, `folder_id`, `created_at desc`, `id desc`) where `deleted_at is null` for the folder view, which shows subfolders first (by name, ignoring case, numbers in number order) and then documents in one fixed order, newest upload first, like the main list; moving a document doesn't change its place.

## Considered Options

- **`ltree` paths**: fast subtree tests, but needs an extension and a custom Drizzle type, its labels can't hold real names, and every move rewrites the paths of the whole subtree.
- **An ancestors (closure) table**: plain joins for reads, but a second table whose rows must be rewritten on every move and kept right when two people move at once; the most code of the three.
- **Duplicate names side by side, as Google Drive allows**: people end up with two "Invoices" and file into the wrong one; names unique per parent is what people know from their own computer.
- **No depth limit, or Drive's 100**: 20 is far beyond real use, keeps breadcrumbs readable and recursive queries short, and can be raised without any data change.
- **Refusing to delete a non-empty folder**: no app we compared does this; see the trash rule above.
- **A database rule tying a document's folder to its organization** (a two-column foreign key): `on delete set null` would then also empty the organization column; the api check matches how versions are handled.

## Consequences

- Every create and move of a folder runs in a transaction holding the organization's folder lock.
- At 20 levels, the recursive queries for breadcrumbs and subtrees stay small; all three storage shapes were fast at our sizes, so this one is chosen for least code and migration risk.
- `GET /api/v1/folders` answers with every folder of the organization at once (flat, with `parentId`), a deliberate exception to the ADR on lists paging with a cursor: folder counts stay in the hundreds, and the tree, breadcrumbs, folder picker search and delete counts all work from that one answer. It keeps the `{ items, nextCursor }` wrapper with `nextCursor` always `null`, and clients are told to follow it, so paging can be switched on later without breaking anyone.
- Deleting a folder first locks its subtree's folder rows, so an upload or move into one of them either finishes before the delete (and its document is trashed with the rest) or waits and is refused as `404 folder_not_found`; no document can slip in and land at the top unnoticed.
