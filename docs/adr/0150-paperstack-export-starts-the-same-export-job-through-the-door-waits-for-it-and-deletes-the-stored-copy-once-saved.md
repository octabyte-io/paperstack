# paperstack export starts the same export job through the door, waits for it, and deletes the stored copy once saved

`paperstack export --as <email> (--organization | --folder <path or id>) [--current-only] [--output <file> | -] [--keep] [--json]` does not build the ZIP itself. It goes through the api's local-only door (ADR 0087) and starts the very same export job the web's Export button starts (ADR 0142), so the frozen moment, the one-at-a-time queue, the one-live and five-ready limits, the three tries, the left-out rules and the audit entries are shared, never copied. The door's fixed list gains only starting, reading, cancelling, downloading and deleting an export. With the api stopped, or under `docker compose run --rm`, it refuses as the plugin commands do. `--as` follows ADR 0089 (an active member; `--organization` needs Owner or Admin), and every refusal is the web's own. A folder path is read as that person sees the folders; when two visible folders match, it refuses and lists their ids. There is no selection option.

The command waits, with no time limit, until the export is ready, then downloads it: by default into the backups folder Compose already mounts into the api, under the export's own name (ADR 0131), written as `.partial` and renamed when complete, mode 0600; `--output <path>` picks another file and `--output -` streams it to stdout. Once the file is saved, the command deletes the stored copy (an ordinary `export.deleted`) unless `--keep` is given. Ctrl+C while waiting or building cancels the export as the Cancel button does; Ctrl+C while downloading deletes the `.partial` and leaves the export ready in the person's Exports list.

## Considered Options

- **Building the ZIP in the command's own process** (ADR 0024 style, like `paperstack backup`): works with the api stopped, but every rule of ADR 0142 would need a second copy, and command-line exports would skip the queue and the limits the web keeps.
- **Keeping every command-line export for 7 days like a web export**: a nightly export would hit the five-ready limit on the sixth night and keep a second full copy of every document in storage.
- **Ctrl+C leaving the export building, as a closed browser tab does**: the person's next export would be refused until it finished.
- **A separate exports folder mount**: tidier, but one more line in `compose.yaml` for everyone.

## Consequences

- Exports started from the command line show in the person's Exports list while they build, marked "From the command line"; their audit entries carry the "via the command line" mark, and no ready or failed email is sent.
- Progress (waiting, building N of M documents, downloading bytes) appears as one updating line on stderr only when stderr is a terminal. The final line goes to stdout, or stderr with `--output -`; `--json` prints the api's body for that export and cannot be combined with `--output -`.
- Exit 0 even when View-only documents were left out; backup's warning exit code when files were missing, damaged or deleted while it ran, each named by title; exit 1 when the export failed.
- To read a folder path as the `--as` person sees the folders, the door also lets that person's folder list through (the web's own `listFolders`), for `--as` only; it changes nothing.
- A ZIP of the same name already in the backups folder is never replaced (two exports of one folder on one day): the new one is numbered ` (2)`, ` (3)`, as browsers number downloads and the archive numbers names that clash, and it is named by a hard link that fails when the name is taken, so two exports finishing at once can't overwrite each other either. `--output <file>` names one file on purpose, so it replaces what is there, like `cp`. The warning exit code reads `left out.csv` back from the saved ZIP (from the end of the stream with `--output -`), since the export's body only counts what was left out.
