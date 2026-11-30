# Field values live in one table per type and change one at a time

A field's definition sits in a `fields` table (organization, name, type, position), and a document's values sit in one table per field type: `document_text_values` and `document_number_values` now, with date, yes/no and user tables added later and select picks stored one row per picked option. Each value table holds one row per (document, field), with a foreign key to both, so deleting a field or deleting a document for good removes its values on its own. An empty value is no row at all; clearing deletes the row, so there is only one "empty". Numbers are a Postgres `numeric` with no fixed scale, so `1234.50` comes back with its two decimals, as typed, and travels as decimal text, never a float.

We measured the shapes on 60,000 documents with 20 fields before choosing. One table per type filtered in 0.1 to 15 ms for up to 5 conditions, with good row-count guesses because every value column is full and extended statistics tie the value to its field. One JSON column on the document was the fastest for "is" filters, but ranges and "contains" took 14 to 55 ms unless each user-made field got its own expression index (DDL at runtime, made and dropped with the field); it also made document rows about 6 times bigger, writes 3 to 6 times dearer, and had no foreign keys. One wide table with a column per type misjudged ranges about tenfold and picked slow plans; one text column for every value was the slowest and the largest.

A document's values change one field at a time, as its tags do (see the ADR on a document's tags changing one at a time): `PUT /api/v1/documents/:id/fields/:fieldId` sets one value and `DELETE` on the same address clears it. Both are idempotent and answer the whole document. There is no call that saves all of a document's values at once: Sara filling in Amount while Tom fills in Vendor must keep both, and a "save all" sent from Tom's older screen would wipe out Sara's Amount. Fields are reordered the same way, one at a time (`PATCH /api/v1/fields/:id` with `before`), never by sending the whole order.

## Considered Options

- **One `jsonb` column on the document**: fastest equality filters and planning, but slow ranges and "contains" without per-field indexes, bigger rows, dearer writes, and no foreign keys.
- **One wide table with a column per type**: one place for every value, but poor row-count guesses and 30 to 40 ms plans for a few common conditions.
- **One text column for every value**: one index for all types, but numbers sort as text and casts can fail; the slowest and largest.
- **Save all values of a document at once**: one call for the panel, but it loses concurrent changes unless every caller sends a version check.

## Consequences

- Each new field type adds its own value table and its own filter conditions; select and multi-select add an options table and one row per pick.
- A filter condition is one `EXISTS` on a value table, like the tag filter, and planning time grows with each one, so a filter needs a cap on its conditions.
- Unlike tags, setting or clearing a value is a content change: it moves the document's updated time and updated-by, but only when the value really changes.
