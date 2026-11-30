# Exporting documents

An export takes documents out of PaperStack as one ZIP: their files in the same folders as in
PaperStack, named by their titles, with their older versions, the words read from them and a
spreadsheet of their titles, tags and field values. It opens by double-click on any computer, without
PaperStack. Use it to hand a client's folder to an accountant, keep an offline copy of a year's
invoices or give an auditor everything.

For one document, use **Download** in its row menu or details panel instead: a single document has no
Export.

## Start an export

There are three ways in, each opening the Export dialog:

- **A folder:** choose **Export…** in the folder's ⋯ menu (in the sidebar, on its row, or beside its
  title when it is open). The folder goes in with every folder inside it.
- **Chosen documents:** tick the documents in the list (the box at the start of each row), then press
  **Export** in the bar that appears. Each document keeps its full folder path in the ZIP.
- **The whole organization:** see [Export the whole organization](#export-the-whole-organization).

Anyone who can see a folder can export it, but only the documents you may download go in (see
[Who can see what](access.md)).

## Export the whole organization

> [!NOTE]
> Only the Owner and Admins can do this.

Open **Settings → Organization** and press **Export whole organization…** in its **Export whole
organization** section. Everything you can see goes in: every folder, even empty ones, and every
document in them.

## Choose what goes in

The Export dialog names what you picked (the folder's name, "3 selected documents", or **Export whole
organization**), then counts what goes in:

- **"238 documents go in"**, with ", with the folders inside" for a folder.
- **"12 left out: you may only view them."** Documents where you have only **Can view** stay out,
  since export needs **Can download**. The ZIP lists them by title in `left out.csv`; someone who may
  download them can export them.
- **Documents in the trash are never exported**, even when you ticked them. Restore one from the
  [Trash](trash.md) first to export it.

Documents and folders hidden from you are never counted, exported or named anywhere in the ZIP.

Then pick the versions:

- **All versions** (the default): older versions sit beside each file.
- **Current version only**: smaller and quicker. Older files and their words stay out, but the
  spreadsheet still says how many versions each document has.

Each choice shows its rough size, such as "about 164 MB", worked out from the files' sizes. The ZIP
can come out a little different.

Press **Start export**. The dialog closes and the export tray opens. You can keep working.

### When Start export is off

**Start export** stays off, with a warning line saying why, when:

- **You already have an export being built.** You can run one export at a time: wait for it to
  finish, or cancel it.
- **You already keep 5 ready exports.** Delete one on the Exports page, or wait for one to expire.
- **Nothing to export:** you may only view every one of these documents, and export needs Download.

A second browser tab gets the same answer, so it can't start a second one either.

## Follow an export in the tray

The export tray sits in the bottom-right corner (just above the upload panel when both are open) and
follows you from page to page. If you reload the page while the export is still waiting or being
built, it comes back. Its header says **Exporting**, **Export ready**, **Export failed** or **Export
cancelled**, with what you exported.

- **Waiting to start**: another export is ahead in line. Exports are built one at a time on the
  server, in the order they were started.
- **Building… 1,240 of 5,000 documents**, with a progress bar and how much is written so far, such as
  "850 MB written".
- **Ready · 164 MB · kept until 11 Nov 2026**, with **Download** and **Delete now** (the bin).
- **Failed**, with a short problem such as "storage is full", "storage could not be reached" or
  "something went wrong". Start a new export to try again; if it keeps failing, tell whoever runs the
  server.

Press **Cancel** to stop an export that is waiting or being built. It stops at once, without asking
first. Click the header or the arrow to fold the tray down to its status line, and × to close it
once the export is no longer running. **All your exports** opens the Exports page.

## Find your exports on the Exports page

The **Exports** page (`/exports`) lists your own exports, newest first. Reach it from the tray's
**All your exports**, from **Your exports** on your [Profile](profile.md#find-your-exports), or from
the email. It isn't in the sidebar.

Each row shows what was exported (a folder, a selection or the organization), where it stands, when
it started (such as "Today, 09:12"), and its marks: **All versions** or **Current version only**, how
many were left out, and **From the command line** for one started on the server. A row being built
has **Cancel**; a ready one has **Download** and **Delete now**. Expired and cancelled exports stay
faded, with no buttons, and leave the list 30 days later.

With no exports yet, the page says where Export lives.

## Download an export

Press **Download** in the tray or on the Exports page. The browser saves the ZIP under the export's
own name, such as `PaperStack export - Clients - 2026-11-04.zip`. A download cut off midway on a slow
line picks up where it stopped, so a large export needn't start over.

- **Only you can download your export.** Not even the Owner or an Admin can download someone else's.
- **It is kept 7 days after it is ready**, then deleted. Download it before then, or start a new one.
- When someone deactivates or removes you, your exports are cancelled or deleted at once. When an
  Owner or Admin stops being one, their whole-organization exports go the same way.

When email is set up, PaperStack emails you once your export is ready (with the day it is kept until)
or has failed. The email's **Open your exports** button opens the Exports page; it never holds the
file itself.

## Delete an export

Press **Delete now** (the bin) beside a ready export. It is deleted at once, with its ZIP, without
asking first. Delete exports you no longer need, so a copy of your documents doesn't wait on the
server for the rest of the 7 days, and so you stay under the 5 ready ones.

Every start, download, cancel and delete is written to the organization's
[Audit log](audit-log.md).

## What is inside the ZIP

The ZIP holds one top folder, named like the ZIP itself
(`PaperStack export - <the folder, the organization or "Selection"> - <date>`), so unzipping never
spills files all over. Inside it:

- **`files/`**: each document's file, in the same folders as in PaperStack, named by its title, such
  as `Invoice March.pdf` rather than `scan0001.pdf`. Its older versions sit beside it as
  `Invoice March (version 1).pdf`, `Invoice March (version 2).pdf`. A folder export starts with that
  folder itself; a whole-organization export starts at the top, with documents in no folder straight
  in `files/`. Every file is byte for byte the one stored in PaperStack.
- **`text/`**: the words of each version as plain text, in the same folders as `files/`:
  `<file's name> - file text.txt` for the words read from the file, and
  `<file's name> - <plugin>.txt` for words a plugin handed in, such as OCR (see [OCR](ocr.md)). A
  version with no words has no text file.
- **`documents.csv`**: one row per document, for spreadsheets such as Excel (accents come out right):
  its path in the ZIP, title, file name, description, folder, tags, one column per field, its
  versions, who uploaded it and when. Sort and filter it to find a document, then open its file.
- **`export.json`**: the same, typed for tools and scripts, with each version's change note, size and
  SHA-256 checksum, and the colors of tags and options.
- **`left out.csv`**: the documents you can see in PaperStack that are not in `files/`, with their
  folder and why: you may only view them, or their file went missing, got damaged or was deleted for
  good while the export ran.
- **`READ ME.txt`**: what this ZIP is: who exported what, when, which versions, the counts, what was
  left out and why, and every name it changed.

The export shows your documents as they were at one moment, the moment it started building ("as of"
in `READ ME.txt`). Renames, moves and other changes made while it builds are not in it, so nothing
comes out half old, half new.

Not in an export: documents in the trash, the audit log, the team and who has access, plugin settings
and the records plugins keep for themselves. What plugins wrote into documents (tags, field values,
titles and plugin text) is exported like everything else. A backup of the server keeps the rest.

### Names changed for Windows

Some names can't be used as they are on every computer, so the ZIP names them a little differently,
and `READ ME.txt` lists each one with its name in PaperStack:

- Characters Windows refuses (such as `: ? * " < > |` and `/`) become `-`, and dots or spaces at the
  end are dropped: "Invoice: March?" becomes `Invoice- March-`.
- Names Windows keeps for itself, such as `CON` or `NUL`, get a `_` in front.
- Names longer than 100 characters, or whole paths longer than about 200, are shortened.
- Two documents with the same title in one folder (ignoring upper and lower case) are numbered
  `Invoice.pdf`, `Invoice (2).pdf`, `Invoice (3).pdf`, the oldest first, so nothing is overwritten.

## Open the ZIP

- **Windows:** right-click the ZIP and choose **Extract All…**, or double-click it to look inside.
- **macOS:** double-click the ZIP; it unpacks next to itself.

A very large export (4 GB or more, or 65,535 files and folders or more) is a ZIP64 file, which the
Mac's Archive Utility and some older tools may fail to open. Open it with
[The Unarchiver](https://theunarchiver.com/) or [7-Zip](https://www.7-zip.org/) instead.

To open `documents.csv`, double-click it, or open it from Excel. Its paths point into `files/`.

## Export from the server

Whoever runs the server can make the same ZIP with the `paperstack export` command, for example every
night, in a person's name. Its exports show on that person's Exports page marked **From the command
line** while they are built, and send no email. See [Export](../server/export.md) in the Server
guide.
