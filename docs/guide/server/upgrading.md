# Upgrading

Upgrading moves your server to a newer PaperStack version, and everything comes along: documents
and their versions, files, tags, folders, fields, people and their access, the audit log, access
tokens, and installed plugins with their settings, secrets and data. You start the new version on
the same database and it brings the database up to date on its own, plugins' data included. There is
nothing to run by hand beyond the steps below, and some versions need a few extra steps, listed
under [Extra steps by version](#extra-steps-by-version). People may have to sign in again afterwards.

## The usual upgrade

Do this in the folder that holds `compose.yaml` and `.env`, for example `/srv/paperstack`:

1. **Take a backup**, then copy it off the server, and keep `SECRETS_KEY` apart from it (for
   example in a password manager):

   ```sh
   docker compose exec api paperstack backup
   ```

   It is your only way back if something goes wrong. Where it goes and how to copy it is on the
   [Backups](backups.md) page. (Coming from a PaperStack without `paperstack backup`? The first
   step of [0.12.0](#0120) says how to take the backup by hand.)

2. **Read the steps for your new version** under [Extra steps by version](#extra-steps-by-version), and those of
   every version you skip. Do the **Before you start** ones now; keep the **After it starts** ones
   for the last step.
3. **Get the new version**: from the new release on PaperStack's GitHub releases page
   (`octabyte-io/paperstack`), download `compose.yaml` in place of yours. Keep your `.env`. If you
   keep a `compose.yaml` of your own, change the version at the end of its two PaperStack `image:`
   lines instead (`ghcr.io/octabyte-io/paperstack-api:<version>` and
   `ghcr.io/octabyte-io/paperstack-web:<version>`). Versions before 1.0.0 have no GitHub release,
   only images: to install one (for example to try an upgrade from 0.12.0, the newest), take a newer
   release's `compose.yaml` and end its two `image:` lines with that version. Trying it next to a
   running PaperStack? Give it its own `COMPOSE_PROJECT_NAME` and `WEB_PORT` in `.env`, as in
   [Restore onto a new server](backups.md#restore-onto-a-new-server).
4. **Start it**:

   ```sh
   docker compose pull
   docker compose up -d
   ```

5. **Wait for the upgrade** in the api's log:

   ```sh
   docker compose logs -f api
   ```

   When the database needs it, the api says `Upgrading the database from PaperStack 0.12.0 to PaperStack 1.0.0 (14 steps). This can take a while on a big database: leave PaperStack running.`,
   then `Still upgrading (2 min)…` every 30 seconds, and at the end
   `Upgraded the database to PaperStack 1.0.0 in 2 min.` A small database is done in seconds. If
   no Upgrading line appears, the new version changed nothing in the database: check the PaperStack version on
   `/status` in the next step. Leave
   it running meanwhile: the worker and the web app start once the api is ready. Press Ctrl+C to
   stop reading the log (PaperStack keeps running).

6. **Check it worked**: sign in, open `/status` (for example `http://localhost:3000/status`; signed
   in, it opens Settings → System, which also shows the PaperStack version) and see that every row is up, and open Settings → Plugins to see that no plugin says **Update failed** or
   **Doesn't fit**. Then do the **After it starts** steps.

If something else happens, find it under [If it fails](#if-it-fails).

## Skipping versions

You can go from any older version straight to the newest one: do the steps of every version you
skip, oldest first, then start the newest version once. It does every version's database changes in
that one start.

Going back is different. Each upgrade changes the database to fit the new version, and an older
version doesn't understand what a newer one changed, so it refuses to start on that database rather
than risk your data. Going back to an older version therefore means restoring the backup you took
before upgrading, and whatever was done after that backup is lost. Only when the newer version
changed nothing in the database (some small fix releases don't) do the older images start again as
they are.

## If it fails

A failed start never leaves half a change behind, and the api stops with exit code 1, so Compose
starts it again every few seconds: once the cause is fixed, it recovers on its own. Read what it
says with `docker compose logs api`, then find it here:

- **`docker compose up -d` ends with "dependency failed to start".** The api stopped, or wasn't
  ready in time, so Compose left the worker and the web app down. Its log's last lines say why:
  find them in this list. With the downloaded `compose.yaml` Compose waits up to an hour for an
  upgrade. A `compose.yaml` of your own with a shorter `start_period` in the api's `healthcheck`
  gives up sooner while the upgrade goes on: wait for
  `Upgraded the database to PaperStack <version> in <n> min.` in the log, run `docker compose up -d`
  again, and set `start_period: 1h` there.
- **`Still upgrading (<n> min)…` goes on for a long time.** That is normal on a big database: leave
  it running, and don't restart it. Stopping it loses nothing (the database stays as it was until
  the upgrade is done), but the next start begins the upgrade again from the start.
- **`PaperStack 1.0.0 could not upgrade the database. Nothing was changed: it is still as PaperStack 0.12.0 left it.`**
  It goes on with `Step that failed: …`, `The database said: …`, what to do, and a `Details:` line.
  Nothing was changed, so put your previous version back (its `compose.yaml`, then
  `docker compose up -d`) and keep working on it. Then report it with those lines on PaperStack's
  GitHub Issues page (`https://github.com/octabyte-io/paperstack/issues`), as the message asks.
- **`PaperStack can't reach its database (postgres:5432) after 10 tries: <reason>. Check that the postgres container is running: docker compose ps`**
  Nothing about the upgrade happened. Check that `postgres` shows as running and healthy in
  `docker compose ps`; if it doesn't, `docker compose logs postgres` says why. Once it runs, the api
  starts again by itself.
- **`PaperStack 1.0.0 lost its connection to the database during the upgrade. Nothing was changed. Start PaperStack again once the database is back (docker compose up -d).`**
  The database stopped or restarted in the middle. Nothing was changed: once `postgres` runs again,
  run `docker compose up -d`.
- **`PaperStack 1.0.0 upgraded the database, but could not finish one last step (filling in missing short names): <reason>.`**
  The database is already upgraded, so don't go back to your older images: run
  `docker compose up -d` again to finish it, as its next line says. If it fails the same way again,
  it adds `It failed the same way at the start before, so please report this, with these lines, on PaperStack's GitHub Issues (https://github.com/octabyte-io/paperstack/issues).`:
  report it there.
- **`This database was upgraded by a newer PaperStack (1.2.0), so PaperStack 1.0.0 can't run on it.`**
  Older images were started on a database a newer version already upgraded. Its next line says
  what to do: `Start PaperStack 1.2.0 or newer again. To really go back, restore the backup you took before upgrading.`
  Put that newer version's `compose.yaml` back and run `docker compose up -d`, or go back as below.
  When it doesn't know which newer version it was, it says just "by a newer PaperStack". The worker
  says the same, starting with `The worker:`, and `paperstack reset-password` or
  `paperstack reencrypt-secrets` starting with `paperstack:`.
- **The worker, `paperstack reset-password` or `paperstack reencrypt-secrets` says `The database isn't upgraded to PaperStack 1.0.0 yet. Start the api first: it does the upgrade (docker compose up -d).`**
  Only the api upgrades the database. Run `docker compose up -d` and wait for the upgrade as in
  step 5; the worker starts once the api is ready.
- **A plugin says Update failed, or Doesn't fit.** Settings → Plugins shows each plugin held off
  and why. At the end of an upgrade of the database, the api's log also names the plugins held off
  by their data (Update failed, or Data is newer than this plugin), for example
  `1 plugin is held off: auto-tag (Update failed). See Settings → Plugins.` A plugin that doesn't
  fit isn't in that line. The rest of PaperStack works; only that plugin stays off.
  - **Update failed**: the update of its data failed, so its data stays as it was. Settings →
    Plugins and the api's log say why. Put a fixed version of the plugin in the plugins folder (see
    [Install a plugin archive](plugins.md#install-a-plugin-archive)) and run
    `docker compose restart api worker`: every start tries the update again.
  - **Doesn't fit**: the plugin was made for other PaperStack versions. Get a version of it made for
    this one, put it in the plugins folder and run `docker compose restart api worker`. Until then it
    stays off with its settings and data kept.
- **You want to go back to the version you had.** Restore the backup you took before upgrading,
  with the version that made it: whatever was done since that backup is lost. In the folder of
  `compose.yaml`:
  1. Put back the `compose.yaml` of the version you had.
  2. Stop PaperStack and delete the upgraded database (the backup has it as it was; the files stay):

     ```sh
     docker compose down
     docker volume rm paperstack_paperstack-postgres
     ```

  3. Start the old version on its empty database with `docker compose up -d`, and don't do setup.
  4. Restore the backup from the backups folder (named as `paperstack backup` printed it), as on the
     Backups page's [Restore onto a new server](backups.md#restore-onto-a-new-server):

     ```sh
     docker compose exec api paperstack restore paperstack-backup-2026-11-07-021700-v0.12.0
     ```

## Extra steps by version

The extra steps each version needs beyond [the usual upgrade](#the-usual-upgrade), newest first.
Each is marked **Before you start** (do it before you start the new version) or **After it
starts**. If you skip versions, do the steps of every version you skip, oldest first. Each release's
notes list that version's steps too. A release candidate (such as 1.0.0-rc.1) has the steps under
**Next release**; when nothing shows under it, there is nothing to do by hand.

### Next release

<!--
  How to add a step: one bullet here, in the same commit as the change that needs it.
  Start it with **Before you start:** or **After it starts:**, then say who it is for when it isn't
  everyone, then what to do with the exact command or line in backticks, then why. One or two
  sentences in plain words: no "migrate", "env var" or "breaking". At each release this heading
  becomes the version's heading ("Nothing to do by hand." when it has no step), and a new empty
  Next release goes above it. The rule is also in docs/releasing.md.
-->

### 1.1.0

Nothing to do by hand.

### 1.0.1

Nothing to do by hand.

### 1.0.0

Nothing to do by hand.

### 0.12.0

- **Before you start:** the PaperStack you have now has no `paperstack backup` yet, so back up its
  database and files together by hand, with it stopped so they match: `docker compose stop`, then
  `docker run --rm -v paperstack_paperstack-postgres:/backup/postgres:ro -v paperstack_paperstack-files:/backup/files:ro -v "$PWD":/out alpine tar -czf /out/paperstack-before-0.12.0.tar.gz /backup`
  (with files kept in S3, the bucket keeps them and only the postgres volume counts). Copy the file
  off the server: to go back, you put both volumes back from it.
- **Before you start:** if your `.env` has no `SECRETS_KEY` yet, add one made with
  `openssl rand -hex 32` and keep a copy apart from your backups: the api, the worker and
  `paperstack` won't start without it (see [The secrets key](security.md#the-secrets-key)).
- **Before you start:** make the folders the api now writes and give them to its user, uid 1000:
  `mkdir -p backups plugins ocr-languages && sudo chown 1000:1000 backups plugins ocr-languages`
  (and the same for a folder you moved with `BACKUPS_FOLDER`, `PLUGINS_FOLDER` or
  `OCR_LANGUAGES_FOLDER`), because Docker would make a missing one owned by root, which the api
  can't write (see [Make the folders PaperStack writes](install.md#make-the-folders-paperstack-writes)).
- **Before you start:** if you keep a `compose.yaml` of your own, give the api the backups folder
  (`${BACKUPS_FOLDER:-./backups}` at `/var/lib/paperstack/backups`) and the `ocr-languages` folder,
  give the worker the `ocr-languages` folder read-only, and make the `plugins` and `ocr-languages`
  mounts writable in the api only, as in the new `compose.yaml`: backups and restore need them (see
  [OCR languages](plugins.md#ocr-languages) and [Backups](backups.md)). With the downloaded
  `compose.yaml` there is nothing to do.
- **After it starts:** if your install began on PaperStack 0.1, the owner's email now shows as not
  verified, so a "verify your email" strip appears; follow it once (see
  [Verifying your email](email.md#verifying-your-email)). There is nothing to run.
