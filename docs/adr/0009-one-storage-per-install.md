# One storage per install; switching means copying the files

An install keeps all of its files in one storage at a time, picked by the `STORAGE_PROVIDER` setting (`local` by default, or `s3`). Versions do not record which storage holds their file, and the api never has two storages configured at once. An S3 object's name is exactly the storage key, which is also the file's path under the local storage folder (`<organizationId>/<documentId>/<versionId>`, no prefix). So moving an install from local disk to S3 or back is a plain one-to-one copy done by the self-hoster with a standard tool (for example `rclone copy /var/lib/paperstack/files remote:bucket --exclude ".tmp/**"`), followed by the setting change. The install notes show this. Switching is a rare, deliberate admin action, so remembering the storage on every version would cost far more than the copy.

## Considered Options

- **Each version remembers its storage** (a `storage_provider` column, both storages configured at once): old files stay readable after a switch, but this needs a lasting extra column, two sets of settings live at once, and every download has to choose between storages.
- **A boot guard** that remembers the last provider and refuses to start when it changes while documents exist, unless an override setting is given: catches a forgotten copy, but needs its own stored state and an override for a one-time event. Left out of v0.1.
- **A `STORAGE_S3_PREFIX` setting** for sharing a bucket with other apps: breaks the one-to-one copy, and a separate bucket costs nothing on any service.

## Consequences

- Switching without copying makes older documents fail to download with the normal "file not found" error. Nothing warns about it at boot.
- The key format and the local path layout must stay identical, or the copy stops being one command.
- Moving files from inside PaperStack is not a feature. If one is added later, it builds on this shared key layout.
