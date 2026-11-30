# Paging

Lists come a page at a time, as `{ "items": [...], "nextCursor": "..." }`. Ask for a page size with `limit` (1 to 100; 50 when not sent). For the next page, send the previous page's `nextCursor` as `cursor`, with the same filters. On the last page `nextCursor` is `null`.

```sh
curl "https://paperstack.example.com/api/v1/documents?limit=100&cursor=eyJj…" \
  -H "Authorization: Bearer pst_…"
```

A cursor is opaque: don't read, build or change it, and don't keep it for later. Pass it back exactly as it came. Things added while you page through never shift the pages still to come.
