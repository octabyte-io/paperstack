# Calling the API

PaperStack has one public API, at `/api/v1` on each install, and everything else talks to it the
same way: the web app, a plugin and a script. This page shows how to call it from a plugin and from
a script, with the api client or with curl.

The details live in your PaperStack's API docs, at `/api/docs` (`http://127.0.0.1:3000/api/docs`
while you run `npm run dev`). They list every endpoint with the scope it needs, and have pages on
paging, errors, files, rate limits and changes to the API. This page links to them rather than
copying them, so they are always right for the PaperStack you run.

## From a plugin

A plugin calls the API through `ctx.api`, which every handler, job and call gets. It is the api
client below, already pointed at PaperStack and signed in as your plugin: no address, no token.
Here the Invoice checker finds or makes its tag:

<!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/events.ts -->

```ts
/** The tag "invoice": the one there is (names match ignoring case), or a new one. */
async function invoiceTag(ctx: HandlerContext) {
  const { items } = await ctx.api.tags.list({ query: { name: 'invoice' } });
  return items[0] ?? (await ctx.api.tags.create({ body: { name: 'invoice' } }));
}
```

- `ctx.api` may do what your plugin's approved scopes allow, on what the plugin sees: everything
  but limited folders and documents, which answer `404` as if they didn't exist. See
  [Authentication](authentication.md) for how it is signed in.
- A few endpoints are never for plugins, such as `GET /me`, which is about the person calling.
  They answer `403 not_for_plugins`.
- Its calls stop when `ctx.signal` fires, at your handler's time limit.
- A plugin's own section calls the API differently: as the person looking at it (see
  [Section props](ui-extensions.md#section-props)).

## From a script, with the api client

A script runs anywhere, such as on the computer next to a scanner, and calls PaperStack with an
access token (see [Authentication](authentication.md#access-tokens)). The api client,
`@octabyte-io/paperstack-api-client`, is a typed client for every public endpoint: your editor
knows each call's input and answer.

```sh
npm install @octabyte-io/paperstack-api-client
```

It runs on Node 24 or later, Bun and Deno. The package ships one whole example script,
`examples/file-invoice.ts`, which files an invoice into a "Finance" folder; the blocks below are
parts of it. Give the client your PaperStack's address and the token. It never reads environment
variables itself, so the script does:

<!-- copied from packages/api-client/examples/file-invoice.ts -->

```ts
import { env } from 'node:process';

import { PaperStack, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { fileFromPath, saveToFile } from '@octabyte-io/paperstack-api-client/node';

const url = env['PAPERSTACK_URL'];
const token = env['PAPERSTACK_TOKEN'];
if (url === undefined || token === undefined) {
  throw new Error('Set PAPERSTACK_URL and PAPERSTACK_TOKEN first');
}
const invoice = 'Invoice March.pdf';
const downloadedCopy = 'Invoice March (downloaded).pdf';

const ps = new PaperStack({ url, token });
```

Lists come a page at a time. `ps.paginate` walks every page for you, one item after the other:

<!-- copied from packages/api-client/examples/file-invoice.ts -->

```ts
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

`ps.paginate.pages` gives whole pages instead. Uploads and downloads stream: `fileFromPath` (from
`@octabyte-io/paperstack-api-client/node`) reads a file from disk as it is sent, and `saveToFile`
writes a download straight to disk:

<!-- copied from packages/api-client/examples/file-invoice.ts -->

```ts
// The file is read from disk bit by bit as it is sent, never loaded whole into memory.
const uploaded = await ps.documents.upload({
  query: { folder: finance.id },
  body: { file: await fileFromPath(invoice) },
});
console.log(`Uploaded "${uploaded.fileName}" as document ${uploaded.id}`);
```

The API docs' Paging and Files pages say how pages, uploads and downloads work underneath.

## From a script, with curl

Any tool that speaks HTTP works. Send the access token in the `Authorization` header:

```sh
curl https://paperstack.example.com/api/v1/documents \
  -H "Authorization: Bearer pst_…"
```

The API docs' Getting started and Signing calls pages walk you through a first call.

## When the API refuses

A refusal answers an HTTP status and a problem body whose `code` says what went wrong, such as
`404 document_not_found` or `409 tag_name_taken`; the API docs' Errors page lists how they look,
and each endpoint lists its own codes. The api client throws a refusal as a `PaperStackError`, with
its `status`, `code`, `detail` and the whole `problem`, which may carry more, such as the tag that
already has the name:

<!-- copied from packages/api-client/examples/file-invoice.ts -->

```ts
// Make the tag "Paid"; when it already exists, the refusal carries the existing tag to use instead.
let paid;
try {
  paid = await ps.tags.create({ body: { name: 'Paid', color: 'green' } });
} catch (error) {
  if (!(error instanceof PaperStackError && error.code === 'tag_name_taken')) throw error;
  paid = error.problem.tag;
  if (paid === undefined) throw error;
}
```

When no answer came at all, such as when the server can't be reached, it throws a
`PaperStackConnectionError` instead. In a plugin, `refusalOf(error)` from the SDK answers
`{ status, code, detail }` for a refusal and `undefined` for anything else.

Calling too fast gets `429` with a `Retry-After` header (the error's `headers`): the API docs' Rate
limits page has the numbers.

## Checking a field value

The plugin SDK's main entry gives PaperStack's own rules for a document's value in a field, so a
plugin can check a value exactly as the api will before it sends it: `valueRules` holds one Zod
rule for each `TextValueType` (`text`, `number`, `date`, `date_time`, `link`), and `yesNoRule` and
`chosenOptionRule` cover yes/no and select fields. A rule answers what the api saves (`null`
clears the value) or the messages it refuses the value with:

<!-- not a copy: the plugin SDK's own tests check its answers are the rules’ own -->

```ts
import { valueRules } from '@octabyte-io/paperstack-plugin-sdk';

const total = valueRules.number.safeParse(' 01234.50 ');
// total.success is true and total.data is '1234.50', the text the api saves

const due = valueRules.date.safeParse('2026-02-30');
// due.success is false; due.error.issues[0].message is 'Enter a date like 2026-03-12.'
```

Whether a select field's option id is one of the field's options, the api checks against its own
data, so `chosenOptionRule` only checks that the value is text.
