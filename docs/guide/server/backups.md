# Backups

This page covers what a backup holds, what you must keep apart from it, how to make one every night
and copy it off the server, how to lock and check it, and how to restore it onto a new server or
over an install with data. It ends with what each error means. There is no Settings screen for
backups: everything here is done with [the paperstack command](command.md) on the server.

## What a backup holds and leaves out

`paperstack backup` makes one plain `.tar` file holding the whole install at one moment:

- the database, with every plugin's own data;
- every stored file the database names: each version's file, each thumbnail and each logo, copied
  out of S3 too when files are kept there;
- the `plugins` and `ocr-languages` folders;
- your settings that differ from the default, in `.env` form (`settings.env`), with every secret
  only named and left blank;
- a list of files that were missing or damaged when it was made (`missing-files.json`), and a
  checksum of every entry.

It leaves out:

- every secret: `SECRETS_KEY`, `SECRETS_PREVIOUS_KEYS`, the S3 keys, `SMTP_PASSWORD`,
  `METRICS_TOKEN`, `SENTRY_DSN`, `DATABASE_URL` and `REDIS_URL` (see the next section);
- the settings only Compose or the worker use, such as `WEB_PORT`, `POSTGRES_PASSWORD`, the folder
  settings and how much the worker or a plugin may use;
- `compose.yaml`;
- the background jobs waiting in Valkey: after a restore, the usual catch-ups redo their work;
- the ZIPs of people's exports: after a restore, an export that was ready shows as expired;
- the logs.

## Keep these apart from your backups

Keep each of these somewhere else than the backups, for example in a password manager:

| What                                                                  | Why it isn't in the backup                                                 | If you lose it                                                                                                                                                    |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The whole `.env`                                                      | It holds every secret below; a backup holds only its other settings.       | Download the release's `env.example` again and save it as `.env`. Restore prints the backup's settings that differ, to copy back in; set the secrets as below.    |
| `SECRETS_KEY`                                                         | It unlocks the plugin secrets in the database, so it never sits beside it. | Restore refuses the backup; with `--different-secrets-key` everything comes back except plugin secrets, which Admins enter again.                                 |
| `SECRETS_PREVIOUS_KEYS`, as long as the backups made under them       | A backup made before you changed the key needs that old key.               | Backups made under that key restore only with `--different-secrets-key`, without their plugin secrets.                                                            |
| `STORAGE_S3_ACCESS_KEY_ID` and `STORAGE_S3_SECRET_ACCESS_KEY`         | They open your bucket.                                                     | Make new keys for the bucket with your S3 provider.                                                                                                               |
| `SMTP_PASSWORD`                                                       | It sends email as you.                                                     | Make a new one with your email provider; until then PaperStack sends no email.                                                                                    |
| `METRICS_TOKEN`                                                       | It opens the metrics.                                                      | Set a new one, and give it to your Prometheus.                                                                                                                    |
| `SENTRY_DSN`                                                          | Its key lets anyone send reports to your tracker's project.                | Copy the DSN from your tracker's project again; until then no error reports are sent.                                                                             |
| `POSTGRES_PASSWORD`                                                   | It is the database's own login, set only by Compose.                       | The database on this server keeps the password it was made with, so the api can't reach it. On a new server, pick a new one before the first start, then restore. |
| Your own `compose.yaml`, if you changed it                            | A backup holds PaperStack's data, not how you run it.                      | Download `compose.yaml` from the release again and make your changes again.                                                                                       |
| Your `compose.override.yaml`, if you use one (for example for Garage) | A backup holds PaperStack's data, not how you run it.                      | Write it again from the page that showed it, such as [Storage](storage.md#your-own-s3-server-with-garage).                                                        |

The backup itself holds every document: keep it as safe as the documents.

## Make a backup

```sh
docker compose exec api paperstack backup
```

It writes `paperstack-backup-<UTC time>-v<version>.tar` (for example
`paperstack-backup-2026-11-07-021700-v1.0.0.tar`) into the backups folder: `backups` next to
`compose.yaml`, or the folder `BACKUPS_FOLDER` names in `.env`. That folder must belong to the api's
user, uid 1000 (see [Install](install.md#make-the-folders-paperstack-writes)). The file is readable
by its owner only, and is named `….partial` until it is complete.

PaperStack keeps running while the backup is made, and nobody waits for it: it copies the database
first, then exactly the files that copy names, so the backup matches that one moment. A document
deleted for good while it runs is still in the backup; its file is deleted once the backup ends.
Before it copies the files, it checks that the folder's disk has room for the backup. At a terminal it shows
its size estimate and each step as it goes; in cron or with `--json` it shows nothing but the result.

It ends with an exit code:

- `0`: done, `Backup made: <file> (<size>) in the backups folder.`
- `1`: no backup written; the `error:` line says why (see
  [When something goes wrong](#when-something-goes-wrong)).
- `3`: done, but some files were missing or damaged. Each is named by its document's title and
  version, and the backup lists them in `missing-files.json`. Everything else is in the backup.

The api need not be running. If it is stopped or keeps crashing, back it up all the same:

```sh
docker compose run --rm api paperstack backup
```

`paperstack backup --help` lists every flag. `--json` prints the result for a script.

## Every night and off the server

PaperStack schedules nothing and deletes no backup: cron on the server does both. As root
(`sudo crontab -e`), add a backup every night at 02:17, writing what it says to a log in the backups
folder:

```sh
17 2 * * * cd /srv/paperstack && docker compose exec -T api paperstack backup >> backups/backup.log 2>&1
```

Use your own folder in place of `/srv/paperstack`, and your `BACKUPS_FOLDER` in place of `backups`
if you moved it. If cron reports exit code 3, read the log: it names each file that was missing or
damaged.

A backup left on the same disk dies with the server. Copy each one off it, for example with
[rclone](https://rclone.org) to a remote you set up with `rclone config` (here `offsite`), an hour
later:

```sh
17 3 * * * rclone copy /srv/paperstack/backups offsite:paperstack-backups --include 'paperstack-backup-*.tar'
```

Only finished backups match: one still being made ends in `.partial`. `rclone copy` never deletes on
the remote, so keep or clean up the copies there with your provider's own rules.

Then keep 14 days of backups on the server:

```sh
47 3 * * * cd /srv/paperstack && find backups -name 'paperstack-backup-*.tar' -mtime +14 -delete
```

When you change `SECRETS_KEY`, keep the old one in `SECRETS_PREVIOUS_KEYS` as long as any backup
made under it is kept, here and off the server; take it out only after that (see
[The secrets key](security.md#the-secrets-key)).

## Lock it with age or gpg

A backup is not encrypted. To lock it as it is made, send it to standard output with `--output -`
and through [age](https://age-encryption.org) or gpg; the file name and size are then printed on the
error output:

```sh
docker compose exec -T api paperstack backup --output - | age -r <recipient> > paperstack-backup.tar.age
docker compose exec -T api paperstack backup --output - | gpg --encrypt --recipient sara@example.com > paperstack-backup.tar.gpg
```

With `--output -` nothing is written to the backups folder, so it doesn't have to be writable or
have room: a short-lived copy of the database is made in the api container's own temporary folder,
and no room check is made for the whole backup. Keep the age or gpg key apart from the backups,
like `.env`. To check or restore a locked backup, unlock it on the way in:

```sh
age -d -i key.txt paperstack-backup.tar.age | docker compose exec -T api paperstack restore --check -
gpg --decrypt paperstack-backup.tar.gpg | docker compose exec -T api paperstack restore -
```

## Check a backup

`restore --check` reads a backup once to the end and writes nothing: every entry against its
checksum, the counts in its manifest against what it holds, and its database copy. It says whether
this PaperStack version can restore it, and works with the api stopped and on an install with data.
Give it a name in the backups folder (`.tar` may be left out), a path inside the api container, or
`-` to read it from standard input:

```sh
docker compose exec api paperstack restore --check paperstack-backup-2026-11-07-021700-v1.0.0
docker compose exec -T api paperstack restore --check - < /media/usb/paperstack-backup-2026-11-07-021700-v1.0.0.tar
```

A good backup ends:

```
Backup made 2026-11-07 02:17 UTC by PaperStack 1.0.0, with its files: 1 organization, 12 users, 4210 documents, 4388 versions (18.2 GB), 4388 thumbnails, 1 logo, 2 plugins, 1 OCR language file.
Backup OK: 8812 entries match their checksums.
```

with exit code `0`. A damaged one names each bad entry and ends `error: backup is damaged (N entries)`,
and a cut-off one `error: backup ends early after …`, both with exit code `1`. A backup that carries
a list of files missing when it was made is whole, but ends with exit code `3`. Check a copy now and
then, the one off the server above all.

## Restore onto a new server

Try this once on a spare machine before you need it. Say Sara's server died and she has the backup
on a USB disk, plus the `compose.yaml` and `.env` she kept apart:

1. Install Docker on the new server and make the folder, for example `/srv/paperstack`.
2. Put the kept `compose.yaml` and `.env` in it, and your `compose.override.yaml` if you use one (for
   example for Garage, which `.env` points at). `.env` must have the same `SECRETS_KEY` as when the
   backup was made. `compose.yaml` must run the same PaperStack version as the backup, or a newer one
   (a newer one brings the restored data up to date when it starts).

   Trying this on the same machine as a running PaperStack? Every install's `compose.yaml` is named
   `paperstack`, so a second one would take over the first one's containers and volumes. Give the
   spare install a name and port of its own in its `.env`, for example `COMPOSE_PROJECT_NAME=paperstack-spare`
   and `WEB_PORT=3001` (change the `WEB_PORT` line already there rather than add a second one), and open it at `http://localhost:3001`.

3. Make the folders PaperStack writes and give them to uid 1000:

   ```sh
   mkdir -p backups plugins ocr-languages && sudo chown 1000:1000 backups plugins ocr-languages
   ```

4. Start PaperStack with `docker compose up -d`, and don't do setup: restore wants a fresh install.
5. Check the backup, then restore it, both through standard input:

   ```sh
   docker compose exec -T api paperstack restore --check - < /media/usb/paperstack-backup-2026-11-07-021700-v1.0.0.tar
   docker compose exec -T api paperstack restore - < /media/usb/paperstack-backup-2026-11-07-021700-v1.0.0.tar
   ```

   Restore unpacks the backup into a hidden folder inside the backups folder, so that disk needs room
   for about the backup's size; the folder is deleted at the end. Everything is checked before anything
   changes. While it works, the app says "PaperStack is being restored"; at the end the api and the
   worker restart by themselves, the api once restore has printed its result.

6. Restore says what came back (`Restored …: 1 organization, 12 users, …`). If the backup's settings
   differ from what PaperStack has now, it prints them in `.env` form, each secret named but blank:
   copy them into `.env`, fill in the secrets, then run `docker compose up -d`. On a spare install
   at another address, keep its own `PUBLIC_URL` (and `WEB_PORT`) instead of the printed ones, or
   links in emails point at the old server. If it says a
   plugin's secrets can't be read, enter them again in Settings → Plugins.
7. Everyone signs in again: old sessions, unused password-reset and email-verify links stop working.
   Invites and access tokens keep working. Thumbnails listed as missing are made again by the worker,
   and a missing logo goes back to the default.

Exit code `0` means everything came back; `3` means some version files were already missing when the
backup was made: each is named, and its version is kept without its file. If restore fails, nothing
was changed (a failure while it swaps the restored install in says which parts are back); running the
same restore again is always safe.

Lost `SECRETS_KEY`? Restore refuses with `different_secrets_key`. Add `--different-secrets-key` to
restore anyway: everything comes back, and restore names the plugin secrets to enter again.

To move between local disk and S3 (or another bucket), restore onto a new install whose `.env`
already uses the new storage: restore puts the files into the storage the install uses now, and
never prints the backup's storage settings to copy back.

## Replace an install with data

Restore refuses an install whose setup is done, with `install_not_empty`. To throw away everything on
it and put the backup in its place, add `--replace`. It reminds you to make a backup first and asks
for the organization's name:

```sh
docker compose exec api paperstack backup
docker compose exec api paperstack restore paperstack-backup-2026-11-07-021700-v1.0.0 --replace
```

A script gives the name with `--organization "<name>"` instead (`--yes` never replaces):

```sh
docker compose exec -T api paperstack restore - --replace --organization "Acme Docs" < paperstack-backup-2026-11-07-021700-v1.0.0.tar
```

A wrong name stops it with `wrong_organization_name` and nothing replaced. Files of the old install
the backup doesn't name are deleted soon after the api restarts.

## Big libraries in S3

When the bucket is huge and kept safe another way (its provider's own copies, versioning, a second
bucket), back up everything but the stored files:

```sh
docker compose exec api paperstack backup --without-files
```

The backup is named `…-without-files.tar` and, in place of the files, lists each one by storage key
and SHA-256. It is small, but it is only as good as the bucket: **the bucket must keep deleted files
as long as you keep backups** (turn on S3 versioning, or a lifecycle rule that keeps deleted objects
that long). A document deleted for good has its file removed from the bucket, so an older backup
without files needs that file back.

To check that every file the backup lists is in storage:

```sh
docker compose exec api paperstack restore --check paperstack-backup-2026-11-07-021700-v1.0.0-without-files --files-in-storage
```

Restore one only with `--files-in-storage`, once the files are in the storage the install uses
(bring back deleted ones from the bucket's versions first). Every listed file is looked for there
before anything changes, and restore stops on any missing, naming each. To restore what there is,
add `--allow-missing-files`: it ends `Restore incomplete: N files missing` with exit code `3`, and
the versions without their file are kept.

```sh
docker compose exec -T api paperstack restore - --files-in-storage < paperstack-backup-2026-11-07-021700-v1.0.0-without-files.tar
```

## When something goes wrong

Each refusal prints an `error:` line, then at a terminal a `hint:` line saying what to do. Under
`--json` the code is the `code` on the error output.

- `api_not_running`: restore needs the api running (it holds people off and restarts the api). Start
  it with `docker compose up -d`. `backup` and `restore --check` work without it under
  `docker compose run --rm api`.
- `backup_running`: another backup or a restore is running. Run yours again once it has ended.
- `folder_not_writable`: the api can't write the backups folder (or, for restore, the plugins or
  OCR languages folder). Docker makes a missing folder owned by root: run
  `sudo chown -R 1000:1000` on the folder it names, then run the command again.
- `no_room`: the backups folder's disk lacks room for the backup's estimate, or filled while it was
  written (no backup written), or lacks room for restore to unpack it (nothing changed). Free up room,
  or make the backup with `--output -`, then run it again.
- `storage_unreachable`: the storage stopped answering while the backup copied its files (no backup
  written), or while restore looked for a backup without files' files in it (nothing changed). Check
  the bucket or the files folder is reachable (`/status` shows Storage), then run it again.
- `interrupted`: Ctrl+C. A backup stops with no backup written; a restore stops with nothing changed.
  During the few seconds restore swaps the restored install in, Ctrl+C is held off ("can't stop now:
  swapping in the restored install").
- `backup_not_found`: no backup by that name is in the backups folder, and no file has that path
  inside the api container. Copy the backup into the backups folder, or give it with `-` on standard
  input.
- `backup_partial`: the file is an unfinished backup (`.partial`), still being made or stopped
  partway. Restore a finished one, whose name ends in `.tar`.
- `backup_incomplete`: the backup ends early, so part of it is missing. Copy it again from where you
  keep it and check that copy.
- `backup_damaged`: entries don't match their checksums; each is named. Check another copy of the
  backup, or an older backup.
- `backup_newer`: a newer PaperStack made the backup. Install that version or newer, then restore.
- `backup_unknown_format`: the backup has a format this version doesn't know. Install the version the
  hint names, or newer.
- `install_not_empty`: setup is done on this install. Restore onto a fresh one, or replace this one
  with `--replace` (see [Replace an install with data](#replace-an-install-with-data)).
- `wrong_organization_name`: the name typed or given with `--organization` isn't the organization's.
  Nothing was replaced; type it exactly as PaperStack shows it.
- `needs_terminal`: `--replace` with no terminal to type the name at. Add `--organization "<name>"`.
- `cancelled`: Ctrl+C at the question for the organization's name. Nothing changed.
- `different_secrets_key`: the backup was made under a `SECRETS_KEY` this install doesn't have. Put
  that key in `SECRETS_PREVIOUS_KEYS`, run `docker compose up -d`, restore again, then run
  `paperstack reencrypt-secrets` (see [The secrets key](security.md#the-secrets-key)). Without the
  old key, restore with `--different-secrets-key` and enter the plugin secrets again.
- `files_not_in_storage`: a backup without files, restored without `--files-in-storage`, or with
  files it lists missing from storage (each named; nothing changed). Put them back into the storage,
  or add `--allow-missing-files` (see [Big libraries in S3](#big-libraries-in-s3)).
- `wrong_usage`: a flag that doesn't fit, such as `--output -` with `--json`, `--organization`
  without `--replace` or `--allow-missing-files` without `--files-in-storage`.
- `invalid_settings`: the api's settings can't be read. Fix `.env` as the message says, then run
  `docker compose up -d`.
- `internal_error`: something unexpected, such as a database copy that couldn't be loaded. Before
  the swap nothing was changed: fix the cause and run the same restore again. A failure during the
  swap says which parts are back: restart the api (`docker compose restart api`) and check the
  install.

Exit code `3` is not a failure: the backup or restore is done, and the `warning:` lines name each
file that was missing or damaged.
