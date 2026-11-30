# Preview draws files in the app and keeps the save-never-open headers

The web previews a document's file by reading its bytes itself and drawing them in our own viewer: PDFs as plain pdf.js pages (`react-pdf`), JPG, PNG and WebP in an `<img>`, and TXT fetched as UTF-8 text into a `<pre>`. The bytes come from their own address, `GET /api/v1/documents/{id}/preview`, which uses the `documents.download` action and sends the same headers as a download: `attachment`, `nosniff`, CSP `sandbox`, CORP same-origin, `private, no-store` and no ranges. Since the browser never opens the file as a page, "every served document file is save, never open" (ADR 0005) holds with no exception, and opening the address by hand simply saves the file. Preview serves only PDF, JPG, PNG, WebP and TXT (any other type is `409 document_has_no_preview`, and the web shows "No preview yet" with Download). TXT always goes out as `text/plain; charset=utf-8` and is cut at its first 1 MB on a character boundary.

## Considered Options

- **The browser's own PDF viewer in a frame**: free search, zoom and print, but Chromium's viewer fails under our `sandbox` header and never runs inside a sandboxed frame, so PDFs would lose it, and iPhone and iPad show only page 1 of a framed PDF.
- **pdf.js's full ready-made viewer**: a toolbar for free and the headers kept, but heavy, not our look, and it runs PDF scripts by default.
- **Reusing `/download` for preview**: no new address, but no place for the five-type gate or the TXT rules, and later audit entries could not tell a preview from a download.

## Consequences

- There is no search, zoom or print of our own: zoom is the browser's, and printing is "Download, then print".
- pdf.js waits for the whole file before drawing; Range (partial reads, `206`, forwarder support) can be added later on the same address.
