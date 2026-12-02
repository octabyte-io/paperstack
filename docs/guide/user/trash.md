# Trash

Deleting a document moves it to the trash, the organization's one shared place where deleted
documents wait 30 days before they are erased. Until then it can be restored just as it was.

Members, Admins and the Owner see **Trash** at the bottom of the sidebar. Viewers have no Trash, as
they can't delete anything.

## Move a document to the trash

Choose **Move to trash** in the document's row menu, or in the **⋯** menu of its details panel or
its [document page](documents.md#document-page). A note **Moved to trash** offers **Undo** to bring it straight back.

You need **Can delete** on the folder. Deleting a folder also moves every document inside it to the
trash (see [Folders](folders.md#delete-a-folder)).

## See what is in the trash

The **Trash** page lists the trashed documents, the most recently trashed first. Each row shows when
and by whom it was trashed, and how many days it has left, in warning colors when few are left. You
see a document there only if you could see it where it was.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/trash/trash-list.dark.png">
  <img alt="The Trash page with one trashed document and its Restore and Delete for good buttons" src="images/trash/trash-list.light.png">
</picture>

A document in the trash is out of use: it has no details panel, can't be downloaded or previewed, and
search never finds it. Restore it first.

## Restore a document

Press **Restore** on its row. The document goes back to its folder just as it was, with every
version, tag, field value and its access.

If its folder was deleted meanwhile, the document goes to the top, under **Documents**. Such documents
are left to the Owner and Admins, and PaperStack asks first, because at the top everyone in the
organization can see it, unless the document is limited: then only the people named on it.

## Delete a document for good

> [!NOTE]
> Only the Owner and Admins can do this.

Press **Delete for good** on its row. PaperStack asks first: the document and its files are removed,
and it can never come back. A document left in the trash for 30 days is deleted for good on its own.

## Empty the trash

> [!NOTE]
> Only the Owner and Admins can do this.

Press **Empty trash** at the top of the Trash page. PaperStack asks first. Everything in the trash is
deleted for good, with its files, and can't be restored afterwards.
