# Install

PaperStack runs with Docker Compose on one address. This page takes you from an empty folder to a
running server. It ends when you open PaperStack in your browser to finish setup.

## Get the compose file and `.env`

1. Make a folder for PaperStack, for example `/srv/paperstack`.
2. From the release you want on PaperStack's GitHub releases page (`octabyte-io/paperstack`),
   download `compose.yaml` and `env.example` into that folder.
3. Save `env.example` as `.env` (`mv env.example .env`). Every setting you change goes in `.env`; `compose.yaml` stays as
   it is, so an upgrade can replace it. Every setting is listed on the [Settings](settings.md) page.

## Set the secrets key

`SECRETS_KEY` is the one setting you must set. Make a new key with:

```sh
openssl rand -hex 32
```

Put it in `.env` as `SECRETS_KEY=<the 64 characters it printed>`, and keep a copy apart from the
server, for example in a password manager. Why it matters and how to change it later is on the
[Security](security.md#the-secrets-key) page.

## Make the folders PaperStack writes

The api writes three folders next to `compose.yaml`: `backups` (where
[backups](backups.md) go), `plugins` and `ocr-languages` (which a restore replaces). The api runs as
uid 1000, and Docker would make a missing folder owned by root, so make them first and give them to
uid 1000:

```sh
mkdir -p backups plugins ocr-languages && sudo chown 1000:1000 backups plugins ocr-languages
```

If you moved one with `BACKUPS_FOLDER`, `PLUGINS_FOLDER` or `OCR_LANGUAGES_FOLDER` in `.env`, do the
same for that folder. A folder the api can't write is refused by `paperstack backup` and `restore`
with `folder_not_writable`, naming the folder.

## Start PaperStack

```sh
docker compose up -d
```

The first start pulls the images and makes the database, so it can take a minute or two. Then
`http://localhost:3000` (or the `WEB_PORT` you set) answers.

## Check that it runs

Open `/status`, for example `http://localhost:3000/status`. It shows whether Web, API, Database and
Storage are up. Once you are signed in, `/status` opens Settings → System instead, which shows the
same rows and the PaperStack version. If the api doesn't come up, its log says why:

```sh
docker compose logs api
```

A wrong or missing setting stops the api at start, and the log lists every problem at once. Fix it
in `.env`, then run `docker compose up -d` again. Settings are read only at start, so restart after
every change to `.env`.

## Setup and the setup code

A fresh install holds no organization yet, so every page sends you to `/setup`. There you name your
organization and create its owner account: name, email and a password of 12 to 128 characters that
is not a common password nor your email or organization name (a long passphrase works well).

To prove you run the server, setup also asks for the **setup code**. The api prints it in its log when it
starts. Read it with:

```sh
docker compose logs api | grep "Setup code"
```

The api logs one JSON line per entry, so the line looks like this (your `pid`, `timestamp` and code
differ):

```
api-1  | {"level":"info","pid":1,"timestamp":1767225600000,"message":"Setup code: K7QM-3XRP (enter it on the setup page; it changes when the api restarts)","context":"Setup","app":"api"}
```

The code is the part after `Setup code:`, here `K7QM-3XRP`.

The code ignores case, spaces and dashes, so `k7qm 3xrp` works too.

- The code lives only in the api's memory. Each time the api restarts before setup is done, it prints a
  new code and the old one stops working: use the last `Setup code` line in the log.
- Once setup is done, no code is printed any more and `/setup` sends you to `/`. Restarting or updating
  does not bring setup back.
- The only way to run setup again is to wipe the database, which deletes everything:
  `docker compose down --volumes`, then `docker compose up -d`.
- If you wipe the database some other way while the api keeps running, restart the api
  (`docker compose restart api`) to get a new setup code; until then setup answers "already done".

Each wrong code is logged as a warning (without the visitor's IP address), so you can spot someone guessing.

### Set up from a terminal

Or set up from the server, with no browser and no setup code (the api must be running):

```sh
docker compose exec api paperstack setup
```

It asks for the same four values, the password hidden and typed twice, follows the same rules and
gives the same organization; its audit entry is marked "via the command line". In a script, pass
`--organization`, `--name` and `--email`, and the password on standard input with
`--password-stdin` (there is no password flag):

```sh
docker compose exec -T api paperstack setup --organization "Acme Docs" --name "Ann Lee" \
  --email ann@example.com --password-stdin --json < owner-password.txt
```

Once setup is done it is refused with `setup_already_done` and changes nothing. See
[The paperstack command](command.md) for the rest of what the command does.

## The parts that come with PaperStack

`compose.yaml` runs five containers: `web` (the pages you open), `api`, `worker` (thumbnails, file
text and plugins, in the background), `postgres` (the database) and `valkey` (the queue of background
jobs). Only `web` is published, on `WEB_PORT`. A few settings change how they run:

- `WEB_PORT`: the port on this machine where PaperStack answers (3000 unless you set it). Put your
  own HTTPS proxy in front of it; see [HTTPS and your proxy](https-and-proxy.md).
- `POSTGRES_PASSWORD`: the password of the internal database user, never published outside Docker.
  Letters, digits, `-` and `_` only. Set it before the first start: the database keeps the password
  it was made with.
- `REDIS_URL`: your own Redis or Valkey instead of the bundled Valkey, such as
  `rediss://default:<password>@cache.example.com:6380` (`rediss://` connects over TLS). That server
  must use `maxmemory-policy noeviction` and save to disk (`appendonly yes`), or jobs can be lost
  without a word. The bundled Valkey still starts then, and stays idle.
- `THUMBNAIL_CONCURRENCY` and `TEXT_CONCURRENCY`: how many thumbnails the worker makes, and how many
  files it reads the text of, at once (2 each). Each one takes memory (reading a file's text up to
  about 512 MB), so raise them only on a server with memory to spare.

How much each plugin may use is on the [Plugins](plugins.md#how-much-a-plugin-may-use) page, and where
files are kept on the [Storage](storage.md) page.

## Open PaperStack in your browser and finish setup

Open PaperStack's address, enter the setup code and create the owner account. From here on, the
User guide's page [Setting up PaperStack the first time](../user/first-time-setup.md) takes over.
