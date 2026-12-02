# AI suggestions and automatic fills

AI is a plugin that ships with PaperStack. Once an Owner or Admin connects it to an AI provider (see
[Connect an AI provider](../server/plugins.md#connect-an-ai-provider) in the Server guide), it suggests a title, a description,
tags and field values for each new document. You decide what to keep, unless your organization lets it
fill some in on its own.

## What AI suggests

AI suggests a title and a description for each new document from its file name and the words
PaperStack read in it, such as "Invoice INV-2041 from Northwind Supplies" for `scan-0193.pdf`. It
also suggests tags: it prefers your existing tags, marks new ones, and a new tag is only created
when someone accepts it. It also suggests values for your fields, only where the text clearly
answers and only for empty fields.

AI needs words to work on. A text PDF gets suggestions straight away from its own words; a phone photo
or a copier scan gets them once OCR has read it (see [Scanned documents and OCR](ocr.md)). Until then
the section says **No words yet**.

The suggestions show in the **AI suggestions** section on the **Details** tab of the
[document page](documents.md#document-page), beside the current values. Everyone who may see the document sees the section; Viewers get no buttons. AI changes
a document on its own only where your organization set it to **Fill in automatically** (see
[AI settings](#ai-settings) below).

A new version, or an old one restored, gets fresh suggestions of its own: they replace the ones still
waiting once they arrive, and a value already accepted or rejected is never offered again. A
suggestion made from an older version says **Made from version** and its number.

## Accept or reject a suggestion

Anyone who may edit the document (**Can edit** on its folder) decides about each suggestion:

- **Accept** writes it into the document, as your own change.
- **Edit** lets you change the suggested words first, then accept them.
- **Reject** drops it. It is never offered again on this document.

Suggested tags show as chips: ✓ adds the tag, × rejects it. A new tag is made only when you accept it,
and only if your role may make tags. Suggested field values show under **Fields**, each with the same
buttons.

Each decision shows a note with **Undo**. A rejected tag stays under **Not added**, where you can bring
it back to waiting.

## Accept everything at once

While two or more suggestions wait, **Accept all** takes the title, the description, every waiting
tag and every field value for a field that is still empty. A note sums up what it took, and anything
it couldn't take and why, such as a document that already has 50 tags.

## Ask AI again

When a document has no suggestions, or its words changed since, press **Suggest with AI** (**Suggest
again** once AI has already worked on it) in the AI section. It says **Working on it…** until the new
suggestions arrive. The section also says **More words were read since these suggestions were made**
when a newer reading of the document is there to suggest from.

To ask for many documents at once, tick them in the list and press **Suggest with AI** in the bar that
appears (up to 1,000 at once). PaperStack asks first, since each document is one request to your AI
provider, which it may charge for.

You need **Can edit** on the folder to ask AI.

## Undo an automatic fill

Values AI wrote on its own are listed under **Filled in automatically** at the top of the AI section.
Each has **Undo**, such as **Undo Total**, while the document still holds the AI's value; **Undo all**
takes back every one. An undone value counts as rejected and is never offered again on that document.
Once someone changed a value by hand, it says **Changed since** and can't be undone there.

The audit log shows the AI plugin as the one who filled them.

## How field values are suggested

AI sees every field except user fields, in your organization's field order, and suggests only for the
ones the text clearly answers. A field that already has a value is skipped, and a multi-select field
with even one option picked counts as having one.

- A select or multi-select field's suggestion is always made of its existing options, each matched by
  name ignoring case and extra spaces, so "acme corporation" finds "Acme Corporation" but "Acme Corp"
  finds nothing. AI never makes a new option.
- A multi-select suggestion keeps the names that match and drops the rest, and accepting it only adds
  options, never removing one picked by hand.
- At most 1,000 options are sent per document in all, taken in field order: a select or multi-select
  field whose options would go past that is left out whole, so the Owner or an Admin moves an important
  one up in Settings → Fields.
- A date and time is kept in the zone the document states, so "09:30 CET" means 09:30 CET. When the
  document states no zone, it is shown as your own time ("12 Mar 2026, 09:30 (your time)") and saved
  in your browser's time zone when you accept it.
- A value that doesn't fit its field (such as text over 255 characters, a name that is none of the
  field's options, or a date with no time for a date and time field) is dropped and shown nowhere.

## When something is wrong

When something is missing or wrong (no key, a refused key, an address that can't be reached), the
document's AI section says so plainly, and Owners and Admins get **Open AI settings**. If the section
says **AI isn't set up yet**, ask the Owner or an Admin to set it up in Settings → Plugins → AI.

## AI settings

> [!NOTE]
> Only the Owner and Admins can do this.

On Settings → Plugins → AI, under the connection settings, each of Title, Description, Tags and Fields
is set on its own to:

- **Off**: the AI isn't asked for it and nothing about it is sent: no tag names with Tags Off, no field
  list with Fields Off;
- **Suggest** (the default): it waits in the document's AI section until someone accepts it;
- **Fill in automatically**: the AI writes it itself.

Fill in automatically only ever replaces a title that is still the file name's, fills a description or
a field that is empty and adds tags you already have. It never replaces a title someone typed or a
description or field value someone wrote, never removes a tag and never creates one. What it may not
write waits as a suggestion instead.

**Allow new tags** (on by default) lets the AI also propose tags you don't have yet, created only when
someone accepts them; turn it off and it picks only from your existing tags. **Use AI on new uploads**
(on by default) sends each new document as soon as its words are read; turn it off and nothing is sent
until someone presses **Suggest with AI** on a document or on documents ticked in the list. Each
document is one request to your provider, which it may charge for, and at most 2 are sent at once; the
rest wait their turn.
