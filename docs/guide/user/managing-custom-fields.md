# Managing custom fields

Custom fields are the named blanks every document gets, such as "Invoice Number", "Customer" or
"Due Date". You decide which fields there are, of which type and in which order; everyone then fills
them in on documents and filters by them (see [Custom fields](custom-fields.md)). Open **Settings**
and pick **Fields**.

> [!NOTE]
> Only the Owner and Admins can do this.

## See your fields

The list shows each field in your organization's order, the order every document's **Fields** card
uses, with its **Type** and how many **Documents** have a value for it. With no fields yet, the page
says **No fields yet** and offers **New field**.

## Make a field

1. Press **New field**. A new row opens at the end of the list.
2. Type the field's name, such as "Invoice Number". No two fields may have the same name, ignoring
   capitals.
3. Pick its type:
   - **Text**: any words, such as a customer name;
   - **Number**: such as an amount;
   - **User**: one of your teammates, such as who is responsible for a contract. Switch on **Allow
     more than one person** to let it hold several;
   - **Select**: one choice from a list you make, such as a department;
   - **Multi-select**: any number of choices from a list you make, such as the topics a document
     covers;
   - **Date** and **Date and time**: such as a due date or a meeting;
   - **Yes/no**: such as "Paid";
   - **Link**: a web address.
4. The **Preview** line under it shows how the field will look on a document. Press **Add field** or
   Enter. **Cancel** or Esc closes the row without making anything.

Every document gets the new field, empty until someone fills it in. Its type can't be changed later:
to change it, make a new field. An organization can have up to 100 fields.

For a select or multi-select field, add its choices next (see below).

## Rename a field

Click the field's name, or pick **Rename** in its ⋯ menu, type the new name and press Enter. Every
value is kept.

## Change the order

Drag a field by its grip on the left to its new place, or pick **Move up** or **Move down** in its ⋯
menu. The new order shows at once on every document's **Fields** card. If it can't be saved, the
field goes back to where it was, with a note saying why.

## Manage the choices of a select field

A select or multi-select field's choices are its **options**. Click **Options** beside its name (it
says how many there are), or pick **Manage options** in its ⋯ menu.

- **Add an option**: type its name in the box under the list, such as "Finance", and press Enter. It
  gets a color of its own and goes at the end.
- **Rename** or **Change color**: pick it in the option's ⋯ menu, then type the new name or pick one
  of the 12 colors.
- **Change the order**: move an option one place with its ↑ and ↓ buttons, or drag it by its grip.
  Documents list a field's options in this order.
- **Remove**: pick it in the option's ⋯ menu. If documents have it chosen, PaperStack asks first,
  such as "Remove HR? 12 documents have it." It comes off every document, including those in the
  trash, and this can't be undone. A select field is then left empty; a multi-select keeps its other
  options.

Every change is saved at once. A field can have up to 200 options. Go back with **Fields** at the
top of the page.

## Let a user field hold more than one person

Pick **Allow more than one person** in a user field's ⋯ menu; its type then reads **User · many**.
**Allow only one person** turns it back, but only while no document, in the trash or not, holds more
than one person in it.

## Delete a field

1. Pick **Delete** in the field's ⋯ menu.
2. PaperStack asks first, such as "Delete the field 'Due Date'?", saying how many documents lose
   their value.
3. Press **Delete field** (or **Delete field and 12 values**).

The field and its value go from every document, including those in the trash. The documents
themselves stay as they are. This can't be undone.
