# Uploading and versions

How files get into PaperStack, what the upload panel shows, what happens with a file you already
have, and how a document keeps every version of its file.

To upload, your role must be Member or above, and the folder must give you at least **Can upload**
(see [Who can see what](access.md)). A Viewer sees no upload buttons at all.

## Upload files

Open the place the files should go: **Documents** for the top, or a folder. Then do one of these:

- press **Upload to** (the button names the place) and pick files;
- open **New ▾** and choose **Upload to** the place (on a phone, the round **+** button at the bottom);
- drag files from your computer and drop them anywhere on the page. A dashed box shows where they go.

An empty place shows a big **Upload your first documents** box (**Upload to** the folder, inside a
folder) that you can click or drop files on. It also says which kinds of file are allowed and how big
they may be.

Each file becomes its own document. Its title starts as the file name without the extension, such as
"Office lease" for `Office lease.pdf`; change it any time (see [Looking at documents](documents.md)).

## Follow your uploads in the upload panel

The upload panel opens in the bottom-right corner (at the bottom of the screen on a phone) as soon as
you drop or pick files. It sends three files at a time; the others say **Waiting** until their turn.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/uploading/upload-panel.dark.png">
  <img alt="The upload panel in the bottom-right corner, with three files sending and two waiting" src="images/uploading/upload-panel.light.png">
</picture>

- Each file shows a bar while it is sent, then where it went.
- **×** on a file stops it, or removes a failed one. **Cancel all** stops every file not yet sent.
- **Retry** sends a failed file again, and **Retry all failed** sends them all.
- **Clear finished** takes the finished files off the list.
- Fold the panel to its one summary line, or close it with its ×. While files are still being sent,
  closing asks first.

Once everything has landed, the panel says **All done** and closes by itself after a few seconds.

You can keep working while files upload: move to another page, even Settings, and the panel goes with
you, with **Go to Documents** to come back. Signing out or closing the tab while files are still being
sent asks first, because that stops them.

## When a file can't be uploaded

A file in red says why it wasn't uploaded:

- **Too big:** each file may be up to 100 MB unless your server allows another size.
- **Not an allowed type:** your server may allow only some kinds of file, such as PDF, pictures and
  office files. A program is never allowed, even when renamed to look like a PDF.
- **A folder:** folders can't be uploaded. Open or make the folder in PaperStack and drop the files
  inside it instead.
- **Too many at once:** you can drop up to 100 files at a time.

The size limit and the allowed types are set on the server (see
[Upload size limit](../server/storage.md#upload-size-limit) and
[Allowed file types](../server/storage.md#allowed-file-types) in the Server guide).

If you upload a great many files very fast, the panel may say **Paused: too many uploads at once** and
count down. It carries on by itself; nothing needs doing.

## Decide about a duplicate

Before a file is sent, PaperStack checks whether exactly the same file is already kept, as any version
of any document you can see, even one in the trash. Title and file name play no part: only the
contents count.

A duplicate waits in amber: **This file already exists**, with a link to the document that already
has it. Choose:

- **Skip** to leave it out; nothing is uploaded.
- **Upload anyway** to add it as a new document all the same.

With several duplicates, **Review** opens a panel that walks them one at a time, showing your file
next to the kept document. Tick **Do the same for the other** files to answer them all at once, or use
**Skip all duplicates** or **Upload all anyway** at the bottom of the upload panel.

When the kept document is in the trash, the warning says so and links to the Trash page, where you can
restore it instead (see [Trash](trash.md)). Two copies of the same file in one batch are caught too:
**Same file as** the other one **in this upload**.

If the check couldn't run, the file is uploaded anyway and marked **This file already existed**, with
**Move the new copy to the trash**.

## Upload a new version

A document keeps every version of its file. When a contract comes back signed, upload the signed copy
as a new version of the same document instead of a new document.

1. Open the [document page](documents.md#document-page): click the document's title.
2. Press **Upload new version** at the top of the page, next to **Copy link** and **Download**.
3. Choose a file or drop it on the box.
4. Type **What changed?** if you like, such as "Signed copy". This change note is optional and can't
   be changed later.
5. Press **Upload**.

The new file becomes the current version: the list shows it, search finds its words and it is what
**Download** gives. A note says **Version 2 uploaded**, with **History** to see the page's Versions tab.
You need **Can edit** on the folder to upload a new version.

If the file is the same as the current version, PaperStack stops you, since nothing would change. If
it is the same as an older version, it offers **Restore** that version instead (see below).

## See every version

Open the [document page](documents.md#document-page) and pick the **Versions** tab. It lists every version, newest first and
grouped by month, the current one marked. Each shows its change note, who saved it and when, its size
and a short checksum, with **Preview** and **Download** for that exact version.

## Go back to an older version

On the **Versions** tab, press **Restore** on the version you want back. PaperStack adds it on top as
a new version marked **Restored from** the old one, such as v4 "Restored from v1". Nothing is lost:
the versions in between stay in the history. A note offers **Undo**, which restores the version that
was current before.

Restoring a version is not the same as restoring a document from the trash. You need **Can edit** on
the folder to restore a version.

## Download a document

Any of these saves the current version under its file name:

- the download button at the end of the document's row;
- **Download** in the document's details panel, or in its ⋯ menu;
- **Download** in the viewer's top bar while you preview it.

To download an older version, use its **Download** on the **Versions** tab. You need **Can download**
on the folder: someone who may only view a document can open its preview but not save its file.
