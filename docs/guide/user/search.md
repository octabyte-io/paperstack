# Searching

Search looks through every document you can see, in every folder, by the words you type. It reads
each document's title, file name, description and the words in its file, and you can narrow it down
by tag, type, who uploaded it, when, and your custom fields.

## Search for a document

1. Click the **Search documents** box in the top bar, or press `/` anywhere.
2. Type a few words, such as `lease 2026`, and press Enter.

The results page shows the documents found, best first. A match in the title, file name or
description always comes before a match found only in the file's words. Matched words are bold: under
a result found in its file, short quotes show the words around the match; otherwise a note says
**Found in the name**. Click a result's name to open its
[document page](documents.md#document-page) (Ctrl-click or middle-click opens it in a new tab), or
anywhere else on the result to open its details panel.

× in the box, or Esc, clears it. On a phone, the magnifier in the top bar opens the box.

## How your words are matched

- A document is found when **every** word you typed appears in it.
- Upper and lower case and accents don't matter: `cafe` finds "Café".
- In the title, file name and description, a word is found even inside a longer word: `lease` finds
  "Sublease".
- In the file's words, a word is found from the start of a word: `inv` finds "invoice", not "skinvest".
- Only the current version of each document is searched, and documents in the trash never are.
- A scanned page or a photo has no words of its own until OCR reads it (see
  [Scanned documents and OCR](ocr.md)).

## Search for an exact phrase

Put words in double quotes to find them together, in that order: `"annual report"` finds "Annual
report 2026" but not "report of the annual meeting".

## Leave documents out

Put `-` in front of a word to leave out the documents it matches: `contract -draft` finds the contracts
that don't say "draft". It works on search keys too: `-tag:paid`.

## Narrow a search with search keys

A word with a colon narrows the search by something other than words: `invoice tag:paid` finds the
paid invoices, and `invoice customer:acme` the invoices whose Customer field holds "acme". The word
before the colon is the search key. Every key is in [Every search key](#every-search-key) at the end
of this page.

Mix as many as you like: `invoice tag:paid type:pdf after:2026-01`. A search holds at most 20 plain
words and 10 key words, of which at most 5 are on your fields.

## Use the filter buttons

You don't have to remember any keys: under the results page's title, the buttons **Tags**, **Type**,
**Uploaded by**, **Date** and **Fields** write them into the search box for you and search at once.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/search/search-results.dark.png">
  <img alt="Search results for tag:invoice, with the filter buttons under the title" src="images/search/search-results.light.png">
</picture>

- **Tags**: tick one or more tags.
- **Type**: tick **PDF**, **Word**, **Excel** or **Image**.
- **Uploaded by**: tick **Me** or teammates.
- **Date**: **Any time**, **Last 7 days**, **Last 30 days**, **Last 12 months**, or **On a day**,
  **Before a day** or **After a day** with a day you pick.
- **Fields**: pick a field, a condition and a value, as in the list's filter (see
  [Custom fields](custom-fields.md#filter-the-list-by-tags-and-fields)).

The buttons stay ticked for the keys in the box. **Clear filters** takes every key out and keeps your
plain words.

## Share a search

The search words are part of the results page's address. Copy it from your browser and send it: a
teammate who opens it sees the same search, finding only what they may see. `by:me` always means
whoever opens it.

## When a search word isn't understood

If a word can't be read, such as a tag that doesn't exist or a date written the wrong way, nothing is
searched. A card says which word wasn't understood, struck through in red, and why, such as **No tag
called "xyz"**. Often it offers **Did you mean** with the right word, or a choice of people when a name
fits several: one click puts it in place of the wrong word and searches again. The browser's Back
button takes you back to the mistake.

## Every search key

Type a key, a colon and a value, with no space between them. Keys ignore upper and lower case. Put a
value with spaces in double quotes: `tag:"to check"`. A comma means "any of": `tag:paid,overdue` finds
documents with either tag. Repeating a key means "all of": `tag:paid tag:2026` needs both.

| Key            | What it finds                                                                                                                                                                             | Example            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `tag:`         | Documents with that tag.                                                                                                                                                                  | `tag:invoice`      |
| `type:`        | Documents of that file type: `pdf`, `word` (or `doc`, `docx`), `excel` (or `xls`, `xlsx`), `jpg` (or `jpeg`), `png`, `image` for any picture, or an exact file type such as `text/plain`. | `type:pdf,word`    |
| `by:`          | Documents uploaded by that person: `me`, their whole email or their whole name.                                                                                                           | `by:me`            |
| `on:`          | Documents uploaded on that day, month or year.                                                                                                                                            | `on:2026-03`       |
| `after:`       | Documents uploaded after that day, month or year (not on it).                                                                                                                             | `after:2026-03-14` |
| `before:`      | Documents uploaded before that day, month or year (not on it).                                                                                                                            | `before:2026`      |
| `has:`         | Documents where that field is filled in, or `has:tag` for documents with any tag.                                                                                                         | `has:"Due Date"`   |
| `no:`          | Documents where that field is empty, or `no:tag` for documents with no tag.                                                                                                               | `no:Customer`      |
| a field's name | Documents whose field has that value (see below).                                                                                                                                         | `customer:acme`    |

Write a day as `2026-03-14`, a month as `2026-03` and a year as `2026`. `on:` also takes a range, both
ends included: `on:2026-01..2026-03`; `*` leaves an end open: `on:2026-01..*`. Days are judged in your
own time zone.

### Searching by a field

Use the field's name as the key, ignoring upper and lower case. Put a name with spaces in double
quotes: `"Invoice Number":INV-2041`. What the value means depends on the field's type:

| Field type          | How to write it                                                                   | Example                                 |
| ------------------- | --------------------------------------------------------------------------------- | --------------------------------------- |
| Text                | Holds the word; `:=` for exactly that value.                                      | `customer:acme`, `customer:="Acme Ltd"` |
| Link                | Holds what you type.                                                              | `website:example.com`                   |
| Number              | That number, or `>`, `<`, `>=`, `<=` before it, or a range with `..`.             | `amount:>500`, `amount:100..500`        |
| Date, Date and time | That day, month or year, or `>`, `<`, `>=`, `<=` before it, or a range with `..`. | `"Due Date":<2026-11`                   |
| Select              | That option's name; a comma for any of them.                                      | `department:legal,finance`              |
| Multi-select        | Has that option; a comma for any of them, repeated for all of them.               | `teams:finance teams:legal`             |
| User                | `me`, a whole email or a whole name; a comma for any of them.                     | `reviewer:me`                           |
| Yes/no              | `yes` or `no`.                                                                    | `paid:no`                               |

When a field has the same name as a built-in key, such as a field called "Type", the built-in key wins;
put the key in quotes to search the field: `"type":contract`.
