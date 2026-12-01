# Storage

This page covers where PaperStack keeps uploaded files: on a Docker volume (the default), in a folder
of your own, or in an S3-compatible bucket. It also covers how big an upload may be and which file
types are allowed.

## Where your files are kept

Uploaded files live on the `paperstack-files` Docker volume, mounted in the api and the worker (which
makes thumbnails in the background) at `/var/lib/paperstack/files` (the api's `STORAGE_LOCAL_PATH` setting, already set in its image). The
database lives on the `paperstack-postgres` volume. Both survive restarts and upgrades. Background jobs waiting their turn are kept by the bundled Valkey on the `paperstack-valkey`
volume; it needs no backup. The worker starts a new file's thumbnail and search text a moment after
the upload is saved (at most 30 seconds), and every 15 minutes catches up on any it missed.

`paperstack backup` copies both into one file, together and at one moment, wherever the files are
kept; see [Backups](backups.md).

## Keep files in a folder of your own

To keep the files in a folder of your own instead, replace the volume in `compose.yaml` (in both the
api and the worker) with a bind mount, for example `- /srv/paperstack/files:/var/lib/paperstack/files`. The api runs as uid 1000, so
that folder must belong to uid 1000 (`sudo chown -R 1000:1000 /srv/paperstack/files`). If the api can't
use the folder, it stops at start and its log names the folder and the uid it runs as:

```sh
docker compose logs api
```

## Storing files in S3-compatible storage

Instead of the `paperstack-files` volume, the api can keep files in a bucket on any S3-compatible
service: Amazon S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, or your own Garage or SeaweedFS.
An install keeps all its files in one storage at a time. To move files you already have, see
[Switching storage](#switching-storage) first.

Set it in `.env` (copy the commented block from the release's `env.example`), then run `docker compose up -d`:

| Setting                        | What it means                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STORAGE_PROVIDER`             | `s3` to use a bucket; `local` (the default) for the volume. While it is `local`, the S3 settings are ignored.                                                 |
| `STORAGE_S3_ENDPOINT`          | Address of the S3 service, for example `https://<account-id>.r2.cloudflarestorage.com`. Empty means Amazon S3.                                                |
| `STORAGE_S3_REGION`            | Region of the bucket. Empty means `us-east-1`. Cloudflare R2 uses `auto`.                                                                                     |
| `STORAGE_S3_BUCKET`            | Bucket name (required). Use a bucket for PaperStack alone: files go in at the top of the bucket, with no prefix setting.                                      |
| `STORAGE_S3_ACCESS_KEY_ID`     | Access key that may read and write the bucket (required).                                                                                                     |
| `STORAGE_S3_SECRET_ACCESS_KEY` | Secret of that key (required). It never appears in the log.                                                                                                   |
| `STORAGE_S3_FORCE_PATH_STYLE`  | `true` for addresses like `endpoint/bucket/file` (path-style), `false` (the default) for `bucket.endpoint/file`. Garage and SeaweedFS need `true`; see below. |

Which services need path-style:

- **Garage, SeaweedFS:** `STORAGE_S3_FORCE_PATH_STYLE=true`.
- **Amazon S3, Cloudflare R2, DigitalOcean Spaces:** leave it `false`.
- **Backblaze B2:** either works.

When the api starts, it checks the bucket and writes and deletes a tiny test file in it. If the bucket
is missing, the api creates it, but only a key that may create buckets can do that. With a key limited to
one bucket (for example an R2 "Object Read & Write" token), create the bucket first in your service's
console.

If anything is wrong, the api stops at start and its log (`docker compose logs api`) names the bucket
and the problem; it never runs with storage it can't use:

| The log says                                                 | What to do                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `STORAGE_S3_BUCKET: is required when STORAGE_PROVIDER is s3` | A setting is missing or not valid; every such problem is listed at once. Fix them in `.env`.            |
| `Access to the S3 bucket ... was refused`                    | The keys are wrong, have no access to the bucket, or the bucket belongs to someone else.                |
| `... the region is probably wrong`                           | Set `STORAGE_S3_REGION` to the bucket's region.                                                         |
| `Can't write to the S3 bucket ...`                           | The key may only read. Use a key that may read and write the bucket.                                    |
| `... doesn't exist and the key may not create it`            | Create the bucket first, or use a key that may create buckets.                                          |
| `The S3 bucket name ... is already taken by someone else`    | Bucket names are shared by everyone on some services. Choose another name.                              |
| `Can't reach the S3 storage for bucket ... after 10 tries`   | The api tried for about 10 seconds. Check `STORAGE_S3_ENDPOINT` and that the storage server is running. |

While PaperStack runs, `/status` shows a **Storage** row (Up, Down or Unknown), the same for the volume
and for S3; it never shows which storage or bucket you use. For your own monitoring, `/api/ready`
answers `{"status":"ok","checks":{"database":"ok","storage":"ok","queue":"ok"}}`, with `"storage":"down"` (and HTTP 503) when the bucket can't be reached; the reason is in the api log. `"queue":"down"` (Valkey not answering) alone keeps HTTP 200, since documents still open and upload.

### Your own S3 server with Garage

To run an S3 server yourself, Garage fits next to PaperStack. Put this in a file `compose.override.yaml`
beside `compose.yaml`; `docker compose up -d` reads both, and `compose.yaml` stays unchanged for
upgrades:

```yaml
services:
  garage:
    image: dxflrs/garage:v2.4.1
    # One node; on first start it makes a key and a bucket from the settings below.
    command: [/garage, server, --single-node, --default-bucket]
    environment:
      GARAGE_RPC_SECRET: ${GARAGE_RPC_SECRET}
      GARAGE_DEFAULT_ACCESS_KEY: ${STORAGE_S3_ACCESS_KEY_ID}
      GARAGE_DEFAULT_SECRET_KEY: ${STORAGE_S3_SECRET_ACCESS_KEY}
      GARAGE_DEFAULT_BUCKET: ${STORAGE_S3_BUCKET}
    configs:
      - source: garage
        target: /etc/garage.toml
    volumes:
      - garage:/var/lib/garage
    healthcheck:
      test: [CMD, /garage, status]
      interval: 2s
      timeout: 5s
      retries: 30
    restart: unless-stopped

  api:
    depends_on:
      garage:
        condition: service_healthy

configs:
  garage:
    content: |
      metadata_dir = "/var/lib/garage/meta"
      data_dir = "/var/lib/garage/data"
      db_engine = "sqlite"
      replication_factor = 1
      rpc_bind_addr = "0.0.0.0:3901"

      [s3_api]
      s3_region = "us-east-1"
      api_bind_addr = "0.0.0.0:3900"

volumes:
  garage:
```

Then add these lines to `.env`. Make the three secrets with `openssl`: the access key is `GK` followed by
`openssl rand -hex 12`; the secret key and `GARAGE_RPC_SECRET` are each `openssl rand -hex 32`.

```sh
# Keep local for now if PaperStack already holds documents; see below.
STORAGE_PROVIDER=s3
STORAGE_S3_ENDPOINT=http://garage:3900
STORAGE_S3_BUCKET=paperstack
STORAGE_S3_ACCESS_KEY_ID=GK<24 hex characters>
STORAGE_S3_SECRET_ACCESS_KEY=<64 hex characters>
STORAGE_S3_FORCE_PATH_STYLE=true
GARAGE_RPC_SECRET=<64 hex characters>
```

If PaperStack already holds documents, keep `STORAGE_PROVIDER=local` for now and start only Garage
with `docker compose up -d garage`, which makes the bucket; then copy the files and switch as
[Switching storage](#switching-storage) says. On a new install with no documents yet, start
everything with `docker compose up -d`.

Garage is not published outside Docker; only the api reaches it. Its files live on the `garage`
volume. `paperstack backup` copies the files out of the bucket into the backup; see
[Backups](backups.md).

## Switching storage

You can also switch by restoring a backup onto a new install that already uses the new storage; see
[Restore onto a new server](backups.md#restore-onto-a-new-server). Otherwise PaperStack does not move
files for you. A file's name in the bucket is exactly its path under the local
storage folder (`<organization id>/<document id>/<version id>`), so switching is a one-to-one copy:

1. Stop PaperStack's api, worker and web: `docker compose stop web worker api`.
2. Copy the files with [rclone](https://rclone.org). The bucket must already exist (the Garage example
   above makes it). Describe the bucket in a file `rclone.env` with the same values as your `.env`:

   ```sh
   RCLONE_CONFIG_REMOTE_TYPE=s3
   RCLONE_CONFIG_REMOTE_PROVIDER=Other
   RCLONE_CONFIG_REMOTE_ENDPOINT=http://garage:3900
   RCLONE_CONFIG_REMOTE_REGION=us-east-1
   RCLONE_CONFIG_REMOTE_ACCESS_KEY_ID=<your access key>
   RCLONE_CONFIG_REMOTE_SECRET_ACCESS_KEY=<your secret key>
   RCLONE_CONFIG_REMOTE_FORCE_PATH_STYLE=true
   RCLONE_CONFIG_REMOTE_NO_CHECK_BUCKET=true
   ```

   For Amazon S3, use `PROVIDER=AWS` and leave the `ENDPOINT` line out. Then, from the local storage
   folder to the bucket (here `paperstack`):

   ```sh
   docker run --rm --network paperstack_default \
     -v paperstack_paperstack-files:/var/lib/paperstack/files --env-file rclone.env \
     rclone/rclone:1.71.2 copy /var/lib/paperstack/files remote:paperstack --exclude ".tmp/**"
   ```

   Or back from the bucket to the local storage folder (`--user 1000:1000` so the api, which runs as
   uid 1000, owns the files):

   ```sh
   docker run --rm --network paperstack_default --user 1000:1000 \
     -v paperstack_paperstack-files:/var/lib/paperstack/files --env-file rclone.env \
     rclone/rclone:1.71.2 copy remote:paperstack /var/lib/paperstack/files
   ```

   If you keep files in a folder of your own, put that folder in place of `paperstack_paperstack-files`
   (for example `-v /srv/paperstack/files:/var/lib/paperstack/files`). If you set
   `COMPOSE_PROJECT_NAME` in `.env`, use that name in place of the leading `paperstack` in both
   `paperstack_default` and `paperstack_paperstack-files`.

3. Change `STORAGE_PROVIDER` in `.env` (`s3` or `local`).
4. Start again: `docker compose up -d`. Delete `rclone.env`, which holds your secret key.

The old copy stays where it was (the `paperstack-files` volume stays mounted even with S3), so you can
keep it as a backup or delete it once the new storage works. If you switch without copying, documents
uploaded before the switch fail to download with "This document's file could not be found on the
server."; copy the files and they work again.

## Upload size limit

One upload may hold a file of up to 100 MB (1 MB = 1024 × 1024 bytes). To change that, set the api's
`UPLOAD_MAX_SIZE_MB` to another whole number of megabytes, 1 or more, under the api's `environment`
in `compose.yaml` (for example `UPLOAD_MAX_SIZE_MB: 500`). Anything else stops the api at start with
a settings error in its log. A bigger file is refused with "The largest file you can upload is N MB."
before it is sent.

If a reverse proxy sits in front of PaperStack, its own request body limit (for example nginx's
`client_max_body_size`) must be at least as big as `UPLOAD_MAX_SIZE_MB`, or it refuses big uploads
before PaperStack sees them.

## Allowed file types

The api judges each uploaded file's type from its first bytes, never from its name, and refuses a type
that isn't allowed. By default it allows PDFs, common pictures, Microsoft Office and OpenDocument files,
and plain text. To change that, set `UPLOAD_ALLOWED_TYPES` in `.env` to the file extensions to allow,
separated by commas. Capitals, spaces and a leading dot don't matter, and listing one extension of a type
allows its other extensions too (`jpg` also allows `jpeg`). The default, ready to copy and edit:

```sh
UPLOAD_ALLOWED_TYPES=pdf,jpg,png,gif,webp,tiff,heic,bmp,docx,xlsx,pptx,doc,xls,ppt,odt,ods,odp,txt,csv,md
```

Not set or empty means this default. A lone `*` allows any file; the api still judges each file's type
from its bytes and keeps `application/octet-stream` when it can't tell. A value with an extension the api
doesn't know, an empty entry (`pdf,,docx`) or `*` mixed with extensions stops the api at start with a
settings error in its log.

Every extension you can list (extensions on one row are one type):

| Kind             | Extensions                                                                           |
| ---------------- | ------------------------------------------------------------------------------------ |
| PDF              | `pdf`                                                                                |
| Pictures         | `jpg` `jpeg` · `png` · `gif` · `webp` · `tiff` `tif` · `heic` `heif` · `bmp` · `svg` |
| Microsoft Office | `docx` · `xlsx` · `pptx` · `doc` · `xls` · `ppt`                                     |
| OpenDocument     | `odt` · `ods` · `odp`                                                                |
| Text             | `txt` · `csv` · `md` `markdown` · `html` `htm`                                       |
| Email            | `eml` · `msg`                                                                        |
| Archives         | `zip` · `7z`                                                                         |
| Programs         | `exe` `dll` · `msi` · `apk` · `dmg` · `deb` · `rpm`                                  |
| Audio            | `mp3` · `wav` · `ogg` `oga` · `opus` · `flac` · `m4a` · `aac`                        |
| Video            | `mp4` `m4v` · `mov` · `webm` · `mkv` · `avi` · `mpg` `mpeg`                          |

Text types (`txt`, `csv`, `md`, `html`, `svg`, `eml`) have no signature in their bytes: a file is taken
as one when it reads as text and its name has that extension. Allowing `html` or `svg` lets in files a
browser can run scripts from; downloads are always saved, never opened in the browser.
