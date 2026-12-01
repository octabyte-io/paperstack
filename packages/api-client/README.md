# @octabyte-io/paperstack-api-client

A typed client for the API of PaperStack, the self-hosted document manager, generated from its
public OpenAPI document. Your editor knows every call's input and answer. Use it in a script, with
an access token you make on PaperStack's Access tokens page; a PaperStack plugin gets it already
signed in, as `ctx.api`.

```sh
npm install @octabyte-io/paperstack-api-client
```

It runs on Node 24 or later, Bun and Deno.

## An example

Give the client your PaperStack's address and the token, then call. Lists come a page at a time,
and `ps.paginate` walks every page for you:

<!-- copied from packages/api-client/examples/file-invoice.ts -->

```ts
const ps = new PaperStack({ url, token });

// Find "Finance" at the top, or make it on a fresh install.
let finance;
for await (const folder of ps.paginate(ps.folders.list)) {
  if (folder.parentId === null && folder.name === 'Finance') {
    finance = folder;
    break;
  }
}
finance ??= await ps.folders.create({ body: { name: 'Finance', parentId: null } });
```

That is part of `examples/file-invoice.ts`, shipped in this package: one whole script that files
an invoice into the "Finance" folder, tags it, lists the folder, downloads the file back and
handles a refusal.

## More

- [Calling the API](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/calling-the-api.md)
  and [Authentication](https://github.com/octabyte-io/paperstack/blob/v1.0.0-rc.2/docs/guide/developer/authentication.md),
  in PaperStack's Developer guide.
- Your PaperStack's API docs, at `/api/docs` on your own PaperStack: every endpoint and event, and
  pages on paging, errors, files and rate limits.

## License

Licensed under Apache-2.0
