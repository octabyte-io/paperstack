# Looking at documents

How to look inside a document without downloading it, what its small picture in the list is, what the
details panel holds and how to change a document's title and description.

## Open a document's details

Click a document's row (or select it and press Enter) to open its details panel from the right. Click
another row and the panel follows it; close it with its × or Esc. Every document has a link of its
own: **Copy link** at the top of the panel copies it to send to a teammate, who sees the document only
if they may (see [Who can see what](access.md)).

Right-click a row, or press its ⋯ button, for its row menu: **Open details**, **Preview**,
**Download**, **Copy link**, **Tags…**, **Move to folder…** and **Move to trash**, each only when you
may do it.

## Preview a document

Press the eye button on a row, **Preview** in its row menu or the details panel, or double-click the
row. The viewer fills the window:

- a **PDF** shows every page, one under another, with "Page 2 of 5" in the top bar;
- a **picture** (JPG, PNG or WEBP) fits the window; click it to see it at full size, and again to fit it;
- a **text file** shows its words (a very long one shows its first part, with a note).

Other kinds of file, such as Word or Excel files, say **No preview yet**: download them to open them
on your computer. **←** and **→** go to the previous and next document of the list, and Esc closes the
viewer. On the **Versions** tab, each version has its own **Preview**, marked **Older version** in the
viewer.

Anyone who may see a document can preview it, even with only **Can view**.

## Read the small pictures in the list

A few seconds after an upload, PDFs and pictures (JPG, PNG, WEBP, GIF and TIFF) get a thumbnail: a
small picture of their first page in place of the file-type icon. Other files keep their icon. A new
version gets a thumbnail of its own, so the list always shows the current version.

## What the details panel shows

From top to bottom, the **Details** tab shows:

- the document's type icon and **title**, and who last changed its details and when ("Edited 2 hours
  ago by Sara Hill");
- its **description**;
- its **Folder**;
- **Download**;
- **Who has access** (see [Who can see what](access.md));
- its **Tags** (see [Tags](tags.md));
- sections added by plugins, such as **OCR** and **AI suggestions** (see
  [Scanned documents and OCR](ocr.md) and [AI suggestions and automatic fills](ai-suggestions.md));
- its **Fields** (see [Custom fields](custom-fields.md));
- a card of facts: **File name**, **Type**, **Size**, **Uploaded** and **Uploaded by**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/documents/details-panel.dark.png">
  <img alt="A document's details panel open on the right of the Invoices folder" src="images/documents/details-panel.light.png">
</picture>

The **Versions** tab lists every version of its file (see
[Uploading and versions](uploading.md#see-every-version)). A plugin may add a tab of its own; tabs that
don't fit go under **More ▾**.

A document marked **Limited** next to its title is seen only by the people chosen for it.

## Document page

Every document also has a page of its own, at `/documents/<id>` in PaperStack's address, with the
file beside all its details. Only people who may see the document can open it; anyone else, and anyone
opening a document that is in the trash or gone, sees **Document not found**. If you are signed out,
PaperStack asks you to sign in and then brings you back to the page.

The top of the page shows where the document sits (its folders, each a link), its **title** (click it
to change it, if you may edit), its version (**v3**), **Limited** when it is, and who last changed it.
Beside them:

- **Copy link** copies the page's address, to send to a teammate;
- **Upload new version**, if you may edit (see [Uploading and versions](uploading.md));
- **Download**, with the file's size, if you may download;
- the **⋯** menu, with the plugins' actions and **Move to trash**, if you may delete. The page then says
  the document is in the trash, with **Undo** to bring it back.

The file fills the left side, drawn as the viewer draws it: PDF pages, a picture or a text file, or
**No preview yet** for other kinds of file. On a phone it sits on top, taking part of the screen, with
the tabs under it. On the right are the tabs:

- **Details**: the description, **Folder**, **Tags**, the plugins' sections, every **Field** (an empty
  one offers **Add** if you may edit) and the facts card, ending with the plugins' own lines. You change
  each in place, as in the details panel.
- **Access**: who has access (see [Who can see what](access.md)). With **Can manage access** you change
  it here; if a change means you can't see the document any more, the page says so and offers a way
  back to Documents.
- **Versions**: every version of the file, to download or restore. **Preview** on a version shows it
  on the left, marked as an older version; **Show the current version** goes back.
- **Activity**, for the Owner and Admins only: the document's entries in the [audit log](audit-log.md),
  newest first, each saying who did what and when. **Show older entries** loads more, and **See all in
  the audit log** opens the audit log filtered to this document. A document nothing has happened to
  yet says so.
- **More ▾**: the tabs plugins add, which work as in the details panel.

## Change the title

The title is the name everyone sees in the list. It starts as the file name without its extension.

1. In the details panel, click the title (a faint pencil shows beside it).
2. Type the new title and press Enter, or click away. Esc keeps the old one.

A title can't be empty. Changing it never changes the file name. You need **Can edit** on the folder.

## Add or change the description

The description is an optional plain-text note about the document, up to 2,000 characters, such as
"Signed by both sides on 3 March". Click **+ Add a description** under the title (or the
description already there) and type; Enter starts a new line. Click away, or press Ctrl+Enter (⌘+Enter
on a Mac), to save, or Esc to cancel. A long description shows its first 4 lines with **Show more**.
Search finds documents by their description too.

## Rename the file

The file name is what a download is saved as. In the facts card, click the **File name**, type the new
name and press Enter. Only the part before the extension changes:
the extension, such as `.pdf`, stays, and the name can't contain `/` or `\`. Renaming never changes
the title.
