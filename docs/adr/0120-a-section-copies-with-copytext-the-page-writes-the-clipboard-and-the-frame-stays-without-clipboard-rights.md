# A section copies with `copyText()`; the page writes the clipboard and the frame stays without clipboard rights

A plugin section can offer a Copy button (the OCR section's "Copy text") without ever getting the clipboard. The SDK's `/ui` entry has `copyText(text): Promise<void>` next to `toast()`, and it works the same wherever the section runs:

- **Native** (official plugins): PaperStack's own copy of the `/ui` entry writes the text to the clipboard and shows the "Copied" toast, or "Couldn't copy" as an error toast when the browser refuses.
- **Sandboxed**: the frame starter's `copyText` sends one new bridge message, `copy`, carrying the text. Our page writes exactly that text and shows "Copied" (or "Couldn't copy"). This adds `copy` to the list of things the frame may ask our page for ("A sandboxed section talks to our page over a private bridge"); everything else, `clipboard` included, is still dropped and logged.

The frame keeps `allow=""` and its Permissions-Policy still turns the clipboard off. The frame can only hand over text: it can't read the clipboard, and it can't put anything on it but plain text it names. A `copy` message is held to the bridge's rules like any other: at most 64 KB (so a sandboxed section copies at most that much, and the SDK README says so), and it counts as one of the frame's 3 toasts per 10 seconds, since it shows one. One past that copies nothing, so a section can't keep overwriting the clipboard behind the person's back.

In a plugin's own tests, `sectionProps()` records each `copyText()` in `recorded.copies` and its "Copied" toast in `recorded.toasts`, as it records toasts. Outside PaperStack's page and outside a test, `copyText()` does nothing.

## Considered Options

- **Give the frame `allow="clipboard-write"`**: the section would call `navigator.clipboard` itself. But a sandboxed frame is a plugin we don't trust; it could then write whatever it liked whenever it had focus, browsers differ on what the permission covers, and the frame page's Permissions-Policy, which turns the clipboard off, would have to be loosened for every plugin to serve one button.
- **A section draws its text and the person selects and copies it by hand**: no new rights, but a scan of hundreds of pages can't be selected comfortably in a 12-line box, and it isn't the one-click Copy every other PaperStack copy button offers.
- **No rate limit on `copy`**: a click is one copy, so the limit rarely bites, but without it a frame could overwrite the clipboard many times a second. Sharing the toast budget keeps one rule for "things the frame shows outside itself".
