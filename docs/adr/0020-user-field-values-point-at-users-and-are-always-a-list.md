# User field values point at users and are always a list

A user field's value points at the person's user row, not at their membership: `document_user_values` holds one row per (document, field, user) with a position that keeps the order people were added in, following the one-row-per-pick plan for select in the ADR on field values living in one table per type. Whether a picked person is deactivated is read live from their membership in the document's organization, so deactivating or reactivating someone never touches stored values. "Uploaded by" already points at users the same way, and `GET /api/v1/users` hands out user ids, so a value, the picker and the document's other person links all speak one id.

On the wire a user field's value is always a list of people, even when the field allows only one: `PUT` sends `{ value: ["<userId>", …] }` in the order to keep, and documents answer `[{ id, name, deactivated }]`. A field's "Allow more than one person" switch (`allow_multiple` on `fields`, user fields only) can be turned on later, and if that changed the value from one person to a list, every client and script reading documents would break the moment an admin flipped it.

`deactivated` joins the shared `UserRef` shape, so every person a document names ("Uploaded by", updated by, deleted by, user field values) says whether they are deactivated, and the web greys them all the same way.

## Considered Options

- **Point at the membership**: ties the value to the organization directly, but splits documents into two kinds of person link, and the picker's list would have to hand out membership ids.
- **One person for a one-person field, a list for a many-person field**: reads more naturally, but the value's shape would change with a field setting.
- **A deactivated flag on user field values only**: smaller change, but "Uploaded by" needs the same marker and would grow a second person shape.

## Consequences

- Only newly added people are checked on save: an id that is malformed, unknown, another organization's or only invited answers `404 user_not_found` (one answer, so ids can't be probed); a deactivated person in the organization answers `409 user_deactivated`, naming them.
- Value rows reference users with delete restricted, as "Uploaded by" does, so a person named in any value can't be deleted; nothing deletes users or memberships today, and a later feature that does must decide what happens to all their traces at once.
