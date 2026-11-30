# Official plugins are built into the api image, in a second read-only plugins place, versioned with PaperStack

A plugin PaperStack ships as a feature (OCR from v0.11, the AI plugin from v0.12) is built into the api image, in a second plugins place inside the image that is read-only and owned by root. The api and the worker read it at start-up next to the mounted `plugins` folder. Both run the same image, so they always load the same code. Being in the image only makes a plugin available: it shows in Settings → Plugins as not installed, and the admin still installs it and turns it on, approving its scopes, like any other plugin. There is no setting to hide it, because a plugin that is never installed costs nothing. Its row carries the usual "Official" badge and no other label.

An official plugin's `version` is always the PaperStack version it ships in (OCR in 0.11.0 is `0.11.0`), and its `paperstack` range allows only that version. The build fails if the two differ. So a needed-plugin range reads in PaperStack's own numbers (`"requires": { "ocr": ">=0.12.0" }`). An upgrade is just pulling the new image: the plugin, the system programs it runs (`tesseract`, `vipsthumbnail`) and the UI fingerprints of "A plugin's screens show natively only when it is official and its UI files are the copy this PaperStack built" can never drift apart. The new version carries on the old runs and data as for any plugin.

When the mounted folder holds a plugin with the same name as one built in, the built-in one is used. The folder copy is listed as "Can't be read" (the name belongs to a plugin built into PaperStack) and never stops start-up. When running from the repo (`pnpm dev`, tests, the smoke test) there is no built-in place: `plugins/ocr` is read from the repo's `plugins` folder like every other plugin there. Only the published image has the second place.

This changes "Plugins arrive as ready-to-run folders, read only at start-up": the mounted folder is no longer the only way in, though everything there still holds for it. It also changes "A plugin's screens show natively only when it is official...": OCR (and later AI) joins the official list. The examples "Hello", "Auto-tag by file type", "File PDFs into a folder" and "Word count" stay in the repo only, never in the image, to be copied in by hand.

## Considered Options

- **A ready-to-run folder attached to each release, copied into `plugins/` by the admin**: every upgrade needs a second manual step. Before 1.0 a plugin fits only one minor version, so a forgotten copy turns OCR into "Doesn't fit this PaperStack" and scans quietly stop being read. The copy could also drift from the programs in the image it runs.
- **The folder copy wins a name clash**: an admin could drop in their own fix, but anyone could also quietly replace the official OCR, and the tested pairing with the image's programs would be lost.
- **Today's rule for two folders with one name (both "Can't be read")**: an old copy left in the folder would switch OCR off.
- **Installed and turned on automatically on upgrade**: it would skip the admin's scope approval and start a new background job on everyone's files without anyone asking.
- **Its own version numbers (1.0.0, 1.1.0 …)**: it is built, tested and shipped with PaperStack anyway, so a second number only adds a lookup table.
