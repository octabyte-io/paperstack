# Files

Upload a file as `multipart/form-data` with one part named `file`: to `POST /api/v1/documents` for a new document, or to `POST /api/v1/documents/{id}/versions` for a new version of one.

```sh
curl https://paperstack.example.com/api/v1/documents \
  -H "Authorization: Bearer pst_…" \
  -F "file=@invoice.pdf"
```

Check `GET /api/v1/uploads/limits` first: it says how large one upload may be and which types of file are allowed. An install may set its own size limit and types, so the endpoints here show only the defaults. A file too large gets `413 file_too_large`; a type not allowed gets `415 file_type_not_allowed`.

Get a document's file through `GET /api/v1/documents/{id}/download`, and a preview a browser can show through `GET /api/v1/documents/{id}/preview`. Each version has its own `…/versions/{number}/download` and `…/versions/{number}/preview`.

Read the words in a document's file through `GET /api/v1/documents/{id}/text` (the current version) or `…/versions/{number}/text`. It answers `state`: `read` with the words in `text`, `not_read_yet` while the file waits to be read, or `failed` when its words couldn't be read; and `cut`: whether the words were shortened at the 1,000,000-character limit.

```sh
curl https://paperstack.example.com/api/v1/documents/{id}/download \
  -H "Authorization: Bearer pst_…" \
  -o invoice.pdf
```
