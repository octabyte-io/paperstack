# Our own storage package with three methods

Files are stored through our own small `@paperstack/storage` package, not a library like FlyDrive. Its `StorageProvider` interface has only three methods: `upload(key, stream)`, `download(key)` and `delete(key)`. The spec's `exists` and `getSignedUrl` are left out until a feature needs them: uploads always use fresh keys, `download` already fails with "not found", and downloads always stream through the api (ADR 0005). FlyDrive, the only maintained Node library shaped for files, would have needed wrapping almost everywhere (its key rules, writes that return nothing, errors that hide "not found", disk writes that can leave half a file), while our own S3 code is only a handful of AWS SDK calls.

The rules every provider follows:

- Streams are Node `Readable`s in both directions (what multer, NestJS `StreamableFile`, the file system and the AWS SDK all use).
- The caller picks the key; storage refuses any key that is not `[a-z0-9-]` parts joined by `/`. Keys are never reused, so there is no "already exists" check: saving to a used key replaces the file.
- `upload` computes the size and SHA-256 while the file streams in and returns `{ sizeBytes, sha256 }`. S3's ETag is not a reliable checksum, and computing both in one place keeps every provider identical. Content type and other facts live only in the database.
- `download` returns `{ stream, size }` and resolves only once storage has confirmed the file is there; otherwise it throws `StorageNotFoundError`. Destroying the stream releases the file handle or connection. An optional byte range (`{ start, end }`, both included) reads only those bytes, for an export's resumable download (ADR 0142); `size` is still the whole file's.
- Only two named errors: `StorageNotFoundError` and `StorageInvalidKeyError`. Every other failure passes through unwrapped. Deleting a missing file is success.
- A failed or cancelled upload leaves nothing under its key (on local disk: temp file, fsync, atomic rename, temp removed on failure).
- Beside the three file methods, every provider has two health methods so the api never needs to know which storage it runs on: `prepare()` at boot (local disk: create the folder and write a probe file; S3: check the bucket, create it if missing, write and delete a probe object; throws with a plain message, so the api stops) and `isReady()` for `/api/ready` (one cheap check, no write; when storage is down it also says why, which the api writes to its log and never into the answer).

## Considered Options

- **FlyDrive**: one contract over disk, S3 and GCS, but the wrapping needed to give it our keys, return values, errors and safe writes costs about as much as writing the package.
- **All five spec methods**: `exists` and `getSignedUrl` would have to be built and tested on every provider with nothing calling them; local disk has no natural signed URL.
- **Storage invents the key**: works, but every library and S3 let the caller choose, and the key is stored on the version row anyway.

## Consequences

- The package is plain TypeScript with no NestJS, built to `dist/` because the api imports it.
- One shared contract test suite runs against every provider, so the S3 provider must pass the same tests as local disk.
- Adding a method later (for example a signed link for an opt-in large-install mode) means implementing it on every provider.
