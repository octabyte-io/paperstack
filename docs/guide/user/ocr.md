# Scanned documents and OCR

OCR reads the words in scans, photos and screenshots, so search finds them by those words. It is a
plugin that ships with PaperStack: an Owner or Admin turns it on in Settings → Plugins → OCR and ticks
the languages your documents are written in (English unless you change it; see [Plugins](plugins.md)).

## What OCR reads

OCR reads JPG, PNG and TIFF pictures, and the pages of a scanned PDF. A PDF that already has words of
its own, such as one saved from a word processor, needs no OCR: search finds its words straight away,
and OCR skips it. Other files, such as Word or Excel files, are never read by OCR.

With **Auto OCR** on (the default), every new document and every new version is read on its own, a
little while after it is uploaded. Once a document is read, search finds it by its words.

## The OCR status

Open a document's [page](documents.md#document-page): on its **Details** tab, the **OCR** section
shows where OCR stands with the current version.

- **Not read yet**: OCR hasn't read this version.
- **Waiting**: it is in line to be read.
- **Reading…**: OCR is reading it now.
- **Done**: read, with the language, the number of pages and when, such as "English · 12 pages · 2 min.
  ago". Done with no words found is still done.
- **Skipped**: OCR didn't read it, and says why, such as **Already has text.**, **OCR doesn't read
  this kind of file.** or **Auto OCR was off.**
- **Failed**: a red box says why, such as **Reading took too long.** or **Can't open the PDF (broken
  or password-protected).** Words read earlier stay, and the box says when they were read.

Everyone who may see the document sees its OCR section. Only the current version's status is shown.

## Copy the words OCR read

Under the status, **Words OCR read** shows every word OCR found, in a box that scrolls. Press **Copy
text** to copy them all, to paste into an email, say. A very long text keeps only its first part, and
the section says so.

## Run OCR again

Press **Run OCR** (for a document not read yet or skipped) or **Run OCR again** (for one done or
failed) at the bottom of the OCR section. The status goes to **Waiting** at once, then **Reading…**
and **Done**. It works even while Auto OCR is off.

You need **Can edit** on the folder to run OCR. Viewers see the status and the words, but no button.

## Read many documents with OCR

Tick documents in the list and press **Read with OCR** in the bar that appears, to read them all, at
most 1,000 at a time. It is there for everyone who may press **Run OCR** on one document, and also
works while Auto OCR is off.

## When a language isn't installed

If a language is ticked but the server has no file for it, each document OCR reads fails with a
message such as "Polish isn't installed on this server" in its OCR section. Whoever runs the server
adds the language (see [OCR languages](../server/plugins.md#ocr-languages) in the Server guide); then
press **Run OCR again** on the document.

## Read documents again

> [!NOTE]
> Only the Owner and Admins can do this.

Two commands on Settings → Plugins → OCR catch up on documents already here, even while Auto OCR is
off.

- **Read documents not read yet** reads each document OCR never read, or skipped while Auto OCR was
  off. Pressing it again reads nothing already read.
- **Read again in the current languages** reads again each document read in other languages than the
  ones ticked now, and each one that failed because a language wasn't installed. On a large library it
  can take hours; documents stay searchable while it runs.

New uploads keep being read meanwhile. To read only some documents again, use **Read with OCR** on
them instead (see above).
