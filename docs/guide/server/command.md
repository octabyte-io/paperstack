# The paperstack command

`paperstack` is the server's one command. Run it inside the api container, while the api is running:

```sh
docker compose exec api paperstack <command> [flags]
```

It changes nothing on its own: it sends the same requests Settings → Plugins and the setup page send
to the running api, through a socket file only the api container has, so every check, refusal and
audit entry is the same as in the browser. Entries it makes name the person given with `--as` and are
marked "via the command line" in the audit log. With the api stopped, under
`docker compose run --rm api`, or in the worker container, it refuses with `api_not_running` and says
to start the api (`backup`, `restore --check` and the two rescue commands are the exception: they
work with the api stopped).

## Every command

| Command                             | What it does                                                      |
| ----------------------------------- | ----------------------------------------------------------------- |
| `paperstack setup`                  | Create the organization and its Owner, with no setup code         |
| `paperstack plugin list`            | List every plugin, its state and its problems                     |
| `paperstack plugin install <name>`  | Install a plugin, off until it is turned on                       |
| `paperstack plugin settings <name>` | Show a plugin's settings, or change them                          |
| `paperstack plugin enable <name>`   | Approve a plugin's scopes and turn it on                          |
| `paperstack plugin disable <name>`  | Turn a plugin off                                                 |
| `paperstack plugin remove <name>`   | Uninstall a plugin, keeping or deleting its data                  |
| `paperstack backup`                 | Make one backup of the whole install                              |
| `paperstack restore <name>`         | Bring a fresh install back from a backup                          |
| `paperstack restore --check <name>` | Check a backup without restoring it, writing nothing              |
| [`paperstack export`](export.md)    | Export a folder or the whole organization into the backups folder |
| `paperstack reset-password <email>` | Print a reset link for someone who can't sign in                  |
| `paperstack reencrypt-secrets`      | Lock every plugin secret again under `SECRETS_KEY`                |

## Flags

`paperstack --help` lists them, and `paperstack <command> --help` gives each one's flags and a script
example. The flags most commands share:

- `--as <email>`: who is acting, needed by `install`, `enable`, `disable`, `remove`, by `settings`
  when it changes something, and by `export`. It must be an active Owner or Admin (for `export`, any
  active member: the export holds what they may download); anyone else is refused and nothing
  changes. There is no password: a shell in the api container is the proof.
- `--yes`: answer the `[y/N]` question yes. It never approves scopes.
- `--approve=<scopes>`: on `enable`, the scopes you approve, separated by commas. It must name exactly
  what the plugin asks for, so a script never approves a scope a plugin update added later.
- `--json`: print exactly the api's answer (the plugin list, the plugin after the change, or its
  settings); a failure prints the api's error body, with its `code`, on the error output.

## Plugin settings from a terminal

`paperstack plugin settings <plugin>` works for every plugin, the same as Settings → Plugins → the
plugin. With no other flag it shows a table of every setting, its value, "(default)" when the default
applies, a secret only as who set it and when, then what the plugin still needs:

```sh
docker compose exec api paperstack plugin settings ocr
docker compose exec api paperstack plugin settings ocr --set languages=eng,deu --set autoOcr=off --as sara@example.com
docker compose exec api paperstack plugin settings ocr --reset autoOcr --as sara@example.com
docker compose exec api paperstack plugin settings mailer --secret apiKey --as sara@example.com
docker compose exec -T api paperstack plugin settings mailer --secret-stdin apiKey --as sara@example.com < key.txt
```

`--set <key>=<value>` (as many as you like) and `--reset <key>` are saved in one go, all or nothing,
and need `--as`. Type a toggle as `on`/`off` (or `true`/`false`, `yes`/`no`), a number as digits and a
select setting by its option's value; empty text counts as a reset. A multi-select setting takes a comma list
in any order (`--set languages=eng,deu`), saved in the plugin's own option order; `--set languages=`
means none ticked, while `--reset languages` brings back the default. An unknown key or a value that
doesn't fit is refused before anything is sent (`wrong_setting`), and an item that isn't one of the
list's options is refused by the api; `--set` without `=` is a usage error.

A secret is never given with `--set`, so it never lands in your shell history: `--secret <key>` asks
for it once at a hidden prompt (refused with `needs_terminal` when no terminal is attached), and
`--secret-stdin <key>` reads one secret from standard input, for scripts. `--reset <key>` clears a
secret. A secret never shows in the output, `--json`, the api log or the audit log.

## Exit codes

Exit codes: `0` done (or already so: installing a plugin that is installed succeeds), `1` couldn't
(refused, failed or cancelled), `2` called the wrong way, or it needs a terminal, `3` done with a
warning (a backup with files missing or damaged, or one checked that carries such a list, or an export
whose files were missing, damaged or deleted while it ran, each named on the error output).

**No terminal, no questions.** When a command would ask something and no terminal is attached
(a script, cron, `docker compose exec -T`), it refuses at once with exit code `2` and names the flag
to add (`--yes`, `--approve=<scopes>`, `--keep-data` or `--delete-data=<name>`, `--organization
"<name>"` for `restore --replace`, or a missing `setup` flag). It never waits for an answer nobody can type.

## Codes only the command gives

Besides the api's own error codes, these come only from the command (as the `code` under `--json`):

- `api_not_running`: the api isn't running; start it and use `docker compose exec`.
- `setup_not_done`: setup isn't done yet; run `paperstack setup` first.
- `wrong_usage`: a wrong command or flag, or a missing `--as`.
- `wrong_setting`: `plugin settings` was given a key or value the plugin's settings can't take.
  Nothing was sent.
- `needs_terminal`: a question with no terminal to answer it (see above).
- `cancelled`: a question answered no, a wrong name typed, or Ctrl+C at a question. Nothing changed.
- `interrupted`: Ctrl+C. A `backup` stopped with no backup written, or a `restore` stopped before
  its swap, so nothing was changed (during the swap Ctrl+C is held off). An `export` waiting or
  building was cancelled; one downloading left its export ready, its `.partial` deleted. A command waiting on the api stopped waiting: the change still finishes
  or fails on the server; check with `paperstack plugin list`.
- `user_not_found` and `user_deactivated`: `reset-password` found no user with that email, or the
  person is deactivated.
- `database_newer`: `reset-password` or `reencrypt-secrets` found a database a newer PaperStack
  upgraded; start that newer PaperStack again (to really go back, restore the backup you took
  before upgrading). Nothing was changed.
- `database_not_upgraded`: `reset-password` or `reencrypt-secrets` found a database not yet
  upgraded to this PaperStack version; start the api first (`docker compose up -d`): it does the
  upgrade. Nothing was changed.
- `backup_running`: `backup` or `restore` found another backup or a restore running; try again once
  it has ended.
- `backup_not_found`: `restore` found no backup by that name in the backups folder, and no file at
  that path.
- `backup_incomplete`: the backup ends early, so part of it is missing; copy it again and check that
  copy.
- `backup_damaged`: entries of the backup don't match its checksums (each one is named); check
  another copy or an older backup.
- `backup_newer`: a newer PaperStack made the backup; install that version or newer to restore it.
- `backup_unknown_format`: the backup's format is unknown to this PaperStack version.
- `install_not_empty`: `restore` found an install whose setup is done; to replace it with the
  backup, run the same restore with `--replace`.
- `wrong_organization_name`: `restore --replace` was given (or typed) a name that isn't the
  organization's. Nothing was replaced.
- `different_secrets_key`: the backup was made under a `SECRETS_KEY` this install doesn't have; put
  that key in `SECRETS_PREVIOUS_KEYS`, restart, restore again, then run `reencrypt-secrets`. With
  `--different-secrets-key` restore goes ahead, naming the plugin secrets to enter again.
- `backup_partial`: `restore` was given an unfinished backup (`.partial`); restore a finished one.
- `no_room`: the backups folder's disk lacks room for the `backup` (its size estimate, or the disk
  filled while it was written: no backup written; `--output -` skips the check), or for `restore` to
  unpack the backup (nothing was changed); free up room and run it again.
- `storage_unreachable`: the storage couldn't be reached while `backup` copied its files, so no
  backup was written, or while `restore` looked for the files of a backup without files, so nothing
  was changed; check the storage is up and run it again.
- `files_not_in_storage`: `restore` was given a backup without files and no `--files-in-storage`,
  or files it lists aren't in storage (each is named; nothing was changed). Put them back into the
  storage the install uses, or add `--allow-missing-files` to restore without them.
- `folder_not_writable`: the api can't write the backups folder `backup` or `export` writes, or the
  plugins, OCR languages or backups folder `restore` changes; make the folder belong to the api's user
  (uid 1000) and run it again.
- `folder_path_ambiguous`: `export --folder` was given a path two folders the person sees have; it
  lists their ids, so give the one to export by its id. Nothing was started.
- `export_failed`: the export `export` waited for failed on the server; its problem is named.
- `export_cancelled`: the export `export` waited for was cancelled in the Exports list before it
  was ready.
- `invalid_settings`: the api's settings can't be read.
- `internal_error`: something went wrong that the command didn't expect.

## A plugin from list to remove

A plugin from list to remove:

```sh
docker compose exec api paperstack plugin list
docker compose exec api paperstack plugin install auto-tag --as sara@example.com
docker compose exec api paperstack plugin enable auto-tag --as sara@example.com
docker compose exec api paperstack plugin disable auto-tag --as sara@example.com
docker compose exec api paperstack plugin remove auto-tag --as sara@example.com
```

Each change asks once before it happens (`enable` lists the scopes and events it approves; `remove`
asks whether to keep the plugin's data). In a script, the same walk:

```sh
docker compose exec -T api paperstack plugin install auto-tag --as sara@example.com --yes --json
docker compose exec -T api paperstack plugin enable auto-tag --as sara@example.com \
  --approve=documents:write,tags:write --json
docker compose exec -T api paperstack plugin disable auto-tag --as sara@example.com --yes --json
docker compose exec -T api paperstack plugin remove auto-tag --as sara@example.com --keep-data --yes --json
```

How to set up from a terminal is on the [Install](install.md#set-up-from-a-terminal) page, how to
make a backup and restore one on the [Backups](backups.md) page, how to export from the server on the
[Export](export.md) page, and the two rescue commands on the
[Email](email.md#locked-out-get-a-reset-link-from-the-server) page (`reset-password`) and the
[Security](security.md#the-secrets-key) page (`reencrypt-secrets`).
