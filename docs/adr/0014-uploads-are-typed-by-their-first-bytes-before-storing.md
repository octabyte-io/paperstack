# Uploads are typed by their first bytes before storing

The api decides an uploaded file's type from the start of its bytes before storage gets any of them. It peeks at the first 64 KB of the stream with `file-type` (plus `@file-type/cfbf` for old Office), checks the result against the allowed types, and only then hands storage the same stream from byte 0. A refused file never reaches storage and leaves no database rows behind, so there is nothing to clean up, and streaming straight to storage (ADR 0008) still holds. The detected type is the one stored on the version and sent on download. The browser's claimed type is never used. The name's extension counts only for text and Office zips, as below.

- **Text has no signature.** If no signature matches, the sample looks like text (valid UTF-8, no zero bytes) and the name's extension is an allowed text type, the file is accepted and its type comes from that extension (`.csv` gives `text/csv`). Otherwise it is refused as an unknown type. The extension only picks between text types and never lets binary bytes through.
- **Office files are zips.** If the bytes still read as plain `zip` and the name ends in an Office or OpenDocument extension (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp`), the file is stored as that Office type. At worst a random zip renamed `.docx` gets in, which is harmless because downloads are always "save, never open" (ADR 0005).
- **Old Office files are Compound File containers.** So are Windows installers (`.msi`), and the part that tells them apart (the container's directory) can lie anywhere in the file. When the first 64 KB show only a plain container, the api reads on, up to 16 MB, to find the directory, and takes the file as a `.doc`, `.xls`, `.ppt` or `.msg` only when the directory holds that type's own part (`WordDocument`, `Workbook`, `PowerPoint Document`, an Outlook property stream) or its root names that type. The name never decides it: an installer renamed `invoice.doc` must not be stored as a Word file. A container whose directory can't be found within 16 MB is refused; the cost is holding up to 16 MB of such an upload in memory while it is checked.
- **XML is text.** A text type such as `svg` that opens with an XML declaration is judged by the text rule above, not refused as XML, so drawings saved by most apps get in when the admin allows them.
- **A few extra aliases.** Besides `jpg`/`jpeg`, `tif`/`tiff` and `heic`/`heif`, the table of known types folds other common spellings of one type into one (`md`/`markdown`, `html`/`htm`, `mpg`/`mpeg` and the like), so listing either allows both.

When a signature does match, it wins over the name. A real PDF named `scan.txt` is accepted and stored as `application/pdf`, and its name is kept as the user gave it. A file of a type that isn't allowed, or with no recognisable type, is refused with `415 file_type_not_allowed`, carrying `detectedType` (or `null`). An empty file is refused with `400 validation_failed` on `file` ("Must not be empty."), because it has no type to check. Stray bytes before a signature (such as junk ahead of `%PDF`) mean no match, so the file is refused. There is no loose search for a signature further into the file.

## Considered Options

- **Store while checking, then delete a refused file**: leaves cleanup work (and a window where the bytes sit in storage) for no gain.
- **Trust the extension or the browser's type**: an `.exe` renamed `.pdf` would get through.
- **Refuse a file whose name and content disagree**: would refuse real files from scanners and exporters that name them badly, with no safety gain since the content is allowed.
- **libmagic in WebAssembly (`wasmagic`)**: knows text and email, but is heavy for a check that only needs the start of the file.

## Consequences

- Signature checks can't stop "polyglot" files (a PDF with a zip appended reads as a PDF). The "save, never open" downloads are the other layer.
- HTML and scripts get in only as text, and only if the admin allows those text types.
