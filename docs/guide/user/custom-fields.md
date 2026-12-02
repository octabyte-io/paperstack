# Custom fields

Fields are blanks your organization adds to every document, such as "Invoice Number", "Customer" or
"Due Date". Every document has every field, empty until someone fills it in. The Owner and Admins
decide which fields there are (see [Managing custom fields](managing-custom-fields.md)); everyone fills
them in and filters by them.

## Fill in a field

1. Open the [document page](documents.md#document-page) (click the document's title). On its **Details**
   tab the **Fields** card lists every field, in your organization's order,
   with its name on the left and its value on the right. An empty field shows a faint **+ Add**.
2. Click the value (or **+ Add**) and fill it in. It is saved at once, with a small **Saved** tick.

How you fill it in depends on the field's type:

- **Text**, **Number** and **Link**: type it, then press Enter or click away. Esc keeps the old value.
  A value that doesn't fit, such as `12abc` in a number field, keeps the box open and says why.
- **Date** and **Date and time**: pick a day from the calendar, or type it in the **Type a date** box
  under the calendar, written the way your browser shows dates (for example 11/02/2026); a date and
  time also takes a time, in your own time zone.
- **Select**: pick one option from the menu; **None** empties it.
- **Multi-select**: tick as many options as you like in the menu; each tick is saved on its own.
  **Clear all** empties it.
- **User**: pick teammates from the list, or **Me**. Each shows as a chip with × to take it off.
- **Yes/no**: tap **Yes** or **No** on its switch, or **Not set**.

Emptying a value shows a note with **Undo**. You need **Can edit** on the folder to fill in fields.
Viewers, and anyone who may only view the document, see only the fields that are filled in.

The AI plugin can suggest values for empty fields (see
[AI suggestions and automatic fills](ai-suggestions.md)).

## Filter the list by tags and fields

The list of any place can be narrowed to the documents with given tags and field values, such as
every invoice from Acme that is due before the end of October.

1. Click the **Filter by tag or field…** box above the list.
2. Type to find a tag or a field and pick it. A tag goes straight into the filter.
3. For a field, pick a condition, such as **is**, **contains**, **before** or **is any of**, then a
   value, and press **Add to filter**.

Each tag and condition shows as a chip, such as "Vendor is Acme" or "Due Date before Oct 31, 2026".
A document must match every chip at once. Click a chip's condition or value to change just that part,
or its × to take it out; the × at the end of the box clears the whole filter.

The conditions depend on the field's type:

- text and link fields: **is**, **contains**;
- number fields: **is**, **less than**, **more than**, **between**;
- date and date-and-time fields: **on**, **before**, **after**, **between**;
- select fields, and user fields holding one person: **is any of**;
- multi-select fields, and user fields holding several people: **has any of**, **has all of**;
- yes/no fields: **is yes**, **is no**, **is not set**.

Every type but yes/no also takes **is empty** and **has a value**. A filter holds at most 10 tags
and conditions together, and at most 5 conditions on fields.

On **Documents** the filter looks through every document you can see, in any folder; inside a folder,
it looks only at the documents directly in that folder.

## Share a filtered list

The filter is part of the page's address, so copy the address from your browser and send it: a
teammate who opens it sees the same filtered list, showing only the documents they may see. If a tag,
field or option in it has since been deleted, that part is left out and a note says so.

## Search with your filter

**Open in search (all folders)**, under the filter, opens the same tags and conditions as search words
on the search page, across every folder (see [Searching](search.md)). There you can add words to look
for as well.
