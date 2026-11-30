# A backup is one plain tar with the manifest first, and PaperStack leaves encryption to the person

`paperstack backup` writes one plain, unsqueezed `.tar` named `paperstack-backup-<YYYY-MM-DD-HHMMSS>-v<version>.tar` (UTC, no colons), first as `….tar.partial` and renamed only once complete; `--output -` streams the same tar to stdout. Inside one top folder, in this order:

- `manifest.json`: a backup format number (starting at 1, apart from the PaperStack version), the PaperStack version and when the backup was made, the newest core migration time (restore refuses a backup from a newer version by it), the storage the files came from (local or S3, no credentials), counts and sizes of what it holds (documents, versions, files and their bytes, users, plugins by name and version, OCR language files), and a one-way fingerprint of the secrets key, never the key, so restore can warn that the backup was made under a different key.
- `database.dump`: `pg_dump` custom format, squeezed with zstd by pg_dump itself.
- `files/<organization>/<document>/<version>…`: the stored files under their own storage keys, whether they came from local storage or S3, so restore puts them back into either without renaming.
- `plugins/` and `ocr-languages/`: the two folders as they are.
- `settings.env`: in `.env` form, the PaperStack settings the api was given that differ from the default; every secret (`SECRETS_KEY`, `SECRETS_PREVIOUS_KEYS`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`, `SMTP_PASSWORD`, `METRICS_TOKEN`, `SENTRY_DSN`, `DATABASE_URL`, `REDIS_URL`) appears only as a commented-out name to set again. Worker-only and Compose-only settings, which the api can't see, are not recorded; whoever runs the server keeps their own `.env`.
- `missing-files.json`: the files the copy found missing or damaged (see "An online backup copies the files its database copy names, and file deletes wait while it runs"), here rather than in the manifest because they are found only while copying; empty when none.
- `checksums.sha256`: last, the checksum of every entry, since the files aren't read yet when the manifest is written.

PaperStack does not encrypt the backup, though it holds every document and password hash: the file is written readable by its owner only (mode 0600), and the docs show piping `--output -` through a tool such as `age` or `gpg`. Compose mounts a backups folder (`${BACKUPS_FOLDER:-./backups}`) into the api, and gives the api the `ocr-languages` folder and both that folder and the plugins folder writable, so restore, which runs in the api, can put them back; the worker, which runs plugin code, keeps both read-only.

## Considered Options

- **ZIP, like an export**: an export must open on any laptop, but a backup is read back by PaperStack and must stream to stdout as it is written, which tar does and ZIP's closing directory does not suit.
- **`.tar.gz`, `.tar.zst` or `.zip` outside**: the dump and most documents (PDFs, JPEGs) are already squeezed, so squeezing again costs time for almost nothing; plain tar streams to stdout and opens anywhere with `tar -xf`.
- **Checksums in the manifest**: would need every file read before the first entry is written, so no streaming.
- **Built-in encryption with a passphrase**: one more secret to lose beside the secrets key, and most people already keep backups on an encrypted disk or bucket.
- **Passing worker-only settings to the api just to record them**: clutter in `compose.yaml` for a list that is only a reminder.
- **Restore leaving the plugins and OCR languages folders to the person**: the backup would hold them but not bring them back, so a plugin's data would return without its code.
