# Hidden folders never block a name, and the trash keeps their documents hidden

A limited folder must give no sign of itself to people outside it, so two rules from earlier ADRs bend. First, folder names are unique only among folders a person can see: creating, renaming or moving a folder is refused for a name clash only when the clashing folder is visible to the person doing it, so the Owner and Admins may end up seeing two folders with the same name side by side and rename one. The unique index on (`organization_id`, `parent_id`, `lower(name)`) from the ADR on folders forming a tree can no longer hold; the api checks visible names instead, under the organization's folder lock it already takes for creates and moves.

Second, the shared trash (see the ADR on deleting moving a document to the trash) shows a document only to people who can see its folder as it is now, and restoring puts it back there. When a folder is deleted, its documents lose their folder and would restore at the top, open to everyone, so every document under it (trashed by that delete or already in the trash) that some people could not see is marked as left to the Owner and Admins: only they see it in the trash, and restoring it to the top warns "Everyone in the organization will be able to see this."

## Considered Options

- **Refuse a clashing name, as before**: tells a Member that a hidden folder of that name exists; the research found this leak in Mayan.
- **Keep a copy of the folder's people on each trashed document**: exact, but a second list to keep in step for a rare case.
- **Refuse deleting a limited folder**: surprises Admins, who see everything and must be able to tidy up.

## Consequences

- The folder-name check moves from the database to the api and must run inside the folder lock, or two creates at once could both pass.
- A document carries a flag (set only by a folder delete) saying the trash shows it to the Owner and Admins only; it is cleared on restore.
- When someone without full sight deletes a folder, the delete is refused if the folder holds anything that person can't see.
- A limited document (ADR 0036) counts as hidden content everywhere here: a folder delete refuses or flags it the same way, it shows in the trash only to people who can see it and could delete it, and every count leaves it out for people who can't see it.
- Moving or renaming a folder that holds something the mover can't see goes ahead: the hidden content rides along, any list it has is trimmed to the people who can see the new place, and the warning names only what the mover can see.
