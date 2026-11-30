# Restore checks the whole backup first, builds the database beside the old one and swaps it in at the end

`paperstack restore <backup>` runs inside the running api. It takes a name in `./backups` (the `.tar` ending is optional), a path, or `-` for stdin, and refuses a `.partial` file. It works in four steps, so a failure before the last one leaves the install as it was.

1. **Unpack and check.** The whole backup is unpacked into a hidden working folder inside the backups folder. The working folder is always deleted at the end. Nothing in the install changes until every check passes:
   - the format number is known;
   - the backup is not newer than this version (ADR 0139's migration list);
   - every checksum matches (a damaged backup is refused whole);
   - the install is empty, or `--replace` is given and the organization's name typed (the prompt says to make a backup first, and PaperStack makes none itself);
   - no backup or other restore is running;
   - the backup's secrets-key fingerprint matches `SECRETS_KEY` or one of `SECRETS_PREVIOUS_KEYS`. If none matches, restore refuses and says to put the old key in `SECRETS_PREVIOUS_KEYS`, restart, run restore again and then `paperstack reencrypt-secrets`. `--different-secrets-key` goes ahead anyway.

   A backup without files follows "A backup may leave out the stored files, and `restore --check` reads a backup without restoring it" (ADR 0146).

2. **Hold off the install.** The api answers people with "PaperStack is being restored" (503) while its health check stays up. Valkey's waiting jobs are emptied, because they point at the old database's rows. The catch-ups for version jobs, thumbnails and texts redo what is needed after the restart.
3. **Build beside.** The dump is restored into a new side database, allowing only the plugin logins' "role does not exist" errors, since the api's start-up repair remakes those logins. The files go by storage key into the storage this install uses now, which may differ from the backup's (so a restore can also move local files to S3). Keys are written once, so extra files are harmless.
4. **Swap and restart.** The side database takes the real database's name and the old one is dropped. Then `./plugins` and `./ocr-languages` are each replaced whole by the backup's copy. The api stops itself on purpose and Compose's `restart: unless-stopped` starts it again; that start runs the migrations and the plugin login repair, and loads the restored plugins. The worker's connections come back on their own to the database of the same name, so it checks every few seconds that the database is still the one it started on, ends itself once it is not, and Compose restarts it to wait for that upgrade (ADR 0139) and load the restored plugins. The api restarts only once the restore command has ended, so the command run in its container prints its result first.

After the swap:

- **Old files:** with `--replace`, the old install's files that the restored database no longer names go onto the "files waiting to be deleted" list (ADR 0129).
- **Sign-ins and links:** every session is removed, so everyone signs in again, along with unused password-reset and email-verify links. Invites and access tokens are kept.
- **Exports:** a backup never holds an export's ZIP (ADR 0142), so an export that was ready comes back expired; one still waiting or running is built again.
- **Files the backup listed as missing:**
  - a thumbnail has its mark cleared, so the worker remakes it;
  - a logo is cleared, so the default shows;
  - a version file keeps its row and is named, by document title and version, at the end, and restore ends with backup's warning exit code.
- **Audit:** restore leaves a note that the api reads on its first start. After the migrations, the api records "restored from backup" by System, marked as from the command line, with the backup's time and version and whether `--replace` was used.

Restore ends by reporting:

- the number of plugin secrets it can't read, by plugin, so they can be entered again;
- in `.env` form, only the settings from the backup's `settings.env` that differ from what the api has now, with the secrets named but blank, then "copy these into your `.env`, then `docker compose up -d`".

A failure during the swap names which parts are back and which aren't. Running restore again with the same backup is always safe.

## Considered Options

- **Restore straight into the live database (`--clean`, or drop then load)**: a failure halfway leaves no working install, and `--clean` leaves newer tables behind.
- **Checking while reading, not unpacking first**: stdin can be read only once and the checksums come last, so damage would be found after the install was changed.
- **Asking the person to stop the worker and restart the api by hand**: more steps to forget, for work Compose's restart policy already does.
- **Taking a backup of the current install automatically before `--replace`**: doubles the time and space for a choice the person can make.
- **Keeping sessions and one-time links from the backup**: sign-ins and reset links from the past would work again.
- **Writing the audit entry during restore**: the restored tables may be older than the code until the migrations run.
