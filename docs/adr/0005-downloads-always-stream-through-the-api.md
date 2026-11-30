# Downloads always stream through the api

Every file download goes through the api, whatever the storage provider: the browser calls `GET /api/v1/documents/{id}/download`, and the api reads the file from storage and passes it on as a stream, never holding the whole file in memory. Even with S3-compatible storage, the browser is never redirected to a presigned storage link. This keeps the one address of ADR 0001 and works with storage that browsers can't reach (many self-hosters keep it on a private network). It also keeps the safety headers (`attachment`, `nosniff`, CSP `sandbox`, CORP same-origin) on every download, which a presigned link can't carry, and keeps the organization check and later permission checks and audit entries in one place.

## Considered Options

- **Presigned storage links** (api checks access, then redirects to a short-lived link on the storage server): saves api bandwidth, but needs storage that browsers can reach and drops the safety headers. Garage's support for setting the file name and type on such a link is unconfirmed. A later opt-in for large installs is possible, but it must keep the safety headers and access checks.

## Consequences

- Download bandwidth goes through the api and the web forwarder, so both must stream with backpressure and destroy the storage stream when the client disconnects.
- The storage provider interface needs a `download` that returns a stream and its size, and fails with "file not found" before any byte is sent; `getSignedUrl` is not part of it until a feature needs it.
