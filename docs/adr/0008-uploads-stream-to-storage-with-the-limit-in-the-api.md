# Uploads stream straight to storage, with the size limit owned by the api

An upload is one `multipart/form-data` request with a single `file` part. The api stays on Express and receives it with Nest's `FileInterceptor` and a small custom multer storage engine that pipes the part straight into the storage provider's `upload`, so the file is never held in memory or copied to a temp folder first; if multer aborts, the engine deletes the key. Size and SHA-256 come from what storage wrote, never from the client.

The install-wide size limit is one api setting, `UPLOAD_MAX_SIZE_MB` (whole megabytes of 1024 × 1024 bytes, default 100). The api enforces it twice: first by refusing any request whose `Content-Length` is above the limit plus a small allowance for the form wrapping (413 before a byte is read, connection kept open), then by multer's file-size limit for requests without a length. The web app learns the limit from the api (`GET /api/v1/uploads/limits`) and only uses it to warn before sending; it never has its own copy of the setting.

The web forwarder must pass `content-length` through and stream the body to the api with `node:http`, which never keeps a copy. It first used Node's fetch, which keeps a copy of the whole request body in memory until the request ends with any redirect mode but `'error'` (measured: about 1 GB held for a 1 GB upload), and which also adds `Cache-Control: no-cache` to every conditional request, so the api could never answer `304` through web.

## Considered Options

- **Switch the api to Fastify** for its stream-to-handler `FileStreamInterceptor`: no gain over a multer storage engine for one route, and it changes the whole api.
- **A hand-written multipart parser**: would redo the limits, abort cleanup and draining that multer 2.4 already does, which is where its long list of denial-of-service fixes came from.
- **Only multer's file-size limit**: the server reads the whole body before answering, so an oversized upload is fully sent before the 413.
- **The web container reads the limit from its own environment**: two settings that drift apart, and users would be told the wrong limit.

## Consequences

- Streaming with `node:http` and the kept `content-length` are load-bearing; going back to fetch brings back the memory blow-up (unless `redirect: 'error'`) and loses `304`s, and dropping the length stops the early refusal working.
- `proxy.ts` and `rewrites` must never match `/api/*`: Next would buffer and silently cut uploads at 10 MB.
- Text fields, if a later version adds any, must come before the file in the form.
- A full disk is answered with 507 `storage_full` so self-hosters can tell it apart from other failures.
- One narrow exception: the organization logo (at most 5 MB, a fixed limit) is read into memory to convert it to a safe PNG, never streamed. It is refused the same two ways, as `413 logo_too_large`.
