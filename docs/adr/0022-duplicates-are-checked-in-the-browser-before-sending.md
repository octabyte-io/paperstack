# Duplicates are checked in the browser before sending

Before a file is sent, the web app works out its SHA-256 in a Web Worker with a small chunked hashing library and asks the api whether the organization already keeps a file with those bytes. If it does, the file waits, outside the upload line, for the user to skip it or upload anyway, before any byte is sent. The browser also compares fingerprints within the batch, so a second identical file warns about the first one even while the first is still uploading. The browser's fingerprint is only a hint for the warning. The api still works out its own SHA-256 while storing (ADR 0008) and reports any match in the upload reply, never refusing the file, so scripts, older browsers and two people uploading the same file at once are covered too. "Upload anyway" is a plain upload: nothing is remembered on the document. If the fingerprint or the check fails, the file is uploaded as usual and the reply is the safety net. The browser's own size and extension checks run first, and any refusal wins over the warning.

## Considered Options

- **Only after sending, in the upload reply**: no browser hashing, but the whole file is sent and a document made before the user can say "skip", so skipping means removing a document.
- **Before sending only under a size**: two behaviours to explain, for a cost (about 0.7 s per 100 MB on a laptop, 3 s on a phone) that is small next to most uploads.
- **`crypto.subtle.digest`**: missing on plain-http installs and needs the whole file in memory, which can crash phone tabs.
- **Trust the browser's fingerprint**: a client could lie; the stored checksum must come from what storage wrote.

## Consequences

- Every upload from the web app is read twice in the browser (once to hash, once to send); the second read comes from the disk cache.
- On a fast LAN the hashing can roughly double the wait for large files.
- A file that waits for an answer gives up its place in the line, so one question never stalls the batch.
