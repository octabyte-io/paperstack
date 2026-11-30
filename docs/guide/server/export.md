# Export

This page covers `paperstack export`, which exports a folder or a whole organization from the server,
for example every night from cron. It makes the very same ZIP that **Export…** makes in the browser
(what is inside is on the User guide's [Exporting](../user/exporting.md) page). Unlike a
[backup](backups.md), an export is for people: it opens by double-click on any laptop, without
PaperStack, but it can't be restored.

## Export from the server

Run it inside the api container, while the api is running, naming who is exporting with `--as`:

```sh
docker compose exec api paperstack export --as sara@example.com --folder "Invoices 2026"
docker compose exec api paperstack export --as sara@example.com --organization
```

- `--folder <path or id>` exports one folder with every folder inside it. A path such as
  `"Clients/Acme"` is read as that person sees the folders, ignoring case. When two folders they see
  have that path, it refuses (`folder_path_ambiguous`) and lists both ids: give the one you want by
  its id instead.
- `--organization` exports the whole organization. Only the Owner and Admins may.
- `--current-only` leaves out older versions (by default every version goes in).

`--as` must be an active member of the organization. The export holds only what that person may
download: documents they may only view are listed in `left out.csv` instead, as in the browser. It
goes through the api, so the web's rules all apply: one waiting or building export per person, at
most five ready ones, and the same audit entries, marked "via the command line". While it builds it
shows in that person's **Exports** list, marked "From the command line". No email is sent.

The command waits, with no time limit, until the export is ready. At a terminal it shows how far it
got on one updating line (waiting, building 1,240 of 5,000 documents, downloading 1.2 of 3.4 GB).
Then it downloads the ZIP and prints its last line:

```text
Export ready: /var/lib/paperstack/backups/PaperStack export - Invoices 2026 - 2026-11-04.zip (412 documents, 3 left out, 1.2 GB)
```

Once the ZIP is saved, the copy kept on the server is deleted (an ordinary "deleted an export" audit
entry). Add `--keep` to also keep it in the person's Exports list for the usual 7 days.

## Where the ZIP goes

By default the ZIP goes into the backups folder (`./backups` next to `compose.yaml`, or
`BACKUPS_FOLDER`; inside the api container it is `/var/lib/paperstack/backups`), under the export's
own name. It is written as `<name>.zip.partial` and renamed once complete, so a half-written ZIP
never looks finished, and only its owner may read it (mode 0600). The folder must belong to uid 1000,
the api's user; otherwise the command refuses with `folder_not_writable` before starting anything.

A ZIP of the same name already in the backups folder is never replaced: two exports of one folder on
the same day give `PaperStack export - Invoices 2026 - 2026-11-04.zip` and
`PaperStack export - Invoices 2026 - 2026-11-04 (2).zip`. A `.partial` left there by a command that
was killed (not stopped with Ctrl+C) is safe to delete.

- `--output <file>` saves the ZIP as that file instead, a path inside the api container (such as
  `/var/lib/paperstack/backups/invoices.zip`). It replaces a file already there, so a script can
  save to the same name every night. Its folder must exist.
- `--output -` sends the ZIP to standard output, to save it on this machine or pipe it elsewhere. Use
  `exec -T`, so no terminal mangles the bytes. The last line then goes to the error output.

```sh
docker compose exec -T api paperstack export --as sara@example.com --organization --output - > export.zip
docker compose exec -T api paperstack export --as sara@example.com --folder "Invoices 2026" --output - | age -r <recipient> > invoices.zip.age
```

## In a script

`--json` prints only the api's answer for the export (its id, state, counts, size and file name), in
place of the last line; warnings about missing files still go to the error output. It can't go with
`--output -`, since standard output then holds the ZIP.

```sh
17 3 * * * cd /srv/paperstack && docker compose exec -T api paperstack export --as sara@example.com --folder "Invoices 2026" >> backups/export.log 2>&1
```

Exit codes:

- `0`: done, even when documents the person may only view were left out.
- `3`: done with a warning: files went missing, were damaged, or were deleted while the export ran,
  so they aren't in the ZIP. Each is named by title on the error output, and `left out.csv` in the
  ZIP lists them:

  ```text
  warning: "Lease 2024" isn’t in the ZIP: its file is missing or damaged
  warning: Export incomplete: 1 file missing, damaged or deleted while it ran (left out.csv in the ZIP lists it).
  ```

  A file missing or damaged in storage needs fixing there: restore it from a [backup](backups.md).

- `1`: refused or failed, with one `error:` line: the web's own refusals (for example a Member asking
  for `--organization`, or a sixth ready export), `export_failed` when the export failed on the
  server (its problem is named), and `export_cancelled` when someone cancelled it in the Exports list.
- `2`: called the wrong way: none or both of `--organization` and `--folder`, an `--output` that is
  empty, a folder, or in a folder that doesn't exist, or `--json` with `--output -`.

## Stopping it

- **Ctrl+C while it waits or builds** cancels the export, as the Cancel button does:
  `error: stopped; the export was cancelled.`
- **Ctrl+C while it downloads** deletes the `.partial` and leaves the export ready in the person's
  Exports list, to download in the browser; it says until when it is kept there. With `--output -`
  it says the ZIP sent to standard output is incomplete instead: throw that one away.
- **A second Ctrl+C** quits at once, without waiting for the cancel to be sent.

All three exit with `1` and the code `interrupted`.

## The api must be running

`paperstack export` talks to the running api through the api container's own socket file. With the
api stopped, under `docker compose run --rm api`, or in the worker container, it refuses with
`api_not_running`:

```text
error: the api isn’t running. Start it (docker compose up -d api) and run this with docker compose exec api paperstack …
```

Start the api with `docker compose up -d api`, then run the command with `docker compose exec api`.
