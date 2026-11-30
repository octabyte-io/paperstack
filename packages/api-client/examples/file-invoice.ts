// Files an invoice into PaperStack, the whole demo in one script: finds or makes the folder "Finance"
// and the tag "Paid", uploads "Invoice March.pdf" (from the folder you run it in) into Finance, tags
// it Paid, lists Finance page by page, downloads the file back next to it, and shows how a refusal
// (here `document_not_found`) is handled.
//
// Run it with an access token holding documents:write, folders:write and tags:write:
//
//   PAPERSTACK_URL=https://dms.example.com PAPERSTACK_TOKEN=pst_... node file-invoice.ts
//
// (or `bun file-invoice.ts`, or `deno run --allow-env --allow-net --allow-read --allow-write file-invoice.ts`).
// The client itself never reads environment variables: this script does, and hands them over.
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

// Find "Finance" at the top, or make it on a fresh install.
let finance;
for await (const folder of ps.paginate(ps.folders.list)) {
  if (folder.parentId === null && folder.name === 'Finance') {
    finance = folder;
    break;
  }
}
finance ??= await ps.folders.create({ body: { name: 'Finance', parentId: null } });

// Make the tag "Paid"; when it already exists, the refusal carries the existing tag to use instead.
let paid;
try {
  paid = await ps.tags.create({ body: { name: 'Paid', color: 'green' } });
} catch (error) {
  if (!(error instanceof PaperStackError && error.code === 'tag_name_taken')) throw error;
  paid = error.problem.tag;
  if (paid === undefined) throw error;
}

// The file is read from disk bit by bit as it is sent, never loaded whole into memory.
const uploaded = await ps.documents.upload({
  query: { folder: finance.id },
  body: { file: await fileFromPath(invoice) },
});
console.log(`Uploaded "${uploaded.fileName}" as document ${uploaded.id}`);

await ps.documents.addTag({ path: { id: uploaded.id, tagId: paid.id } });
console.log(`Tagged it "${paid.name}"`);

// Two documents per page, so a folder holding a few already takes more than one call.
let page = 0;
for await (const documents of ps.paginate.pages(ps.documents.list, {
  query: { folder: finance.id, limit: 2 },
})) {
  page += 1;
  for (const document of documents) {
    const tags = document.tags.map(({ name }) => name).join(', ');
    console.log(`Finance, page ${String(page)}: ${document.title} [${tags}]`);
  }
}

// The download streams straight to disk.
const download = await ps.documents.download({ path: { id: uploaded.id } });
await saveToFile(download, downloadedCopy);
console.log(`Downloaded "${download.fileName ?? invoice}" to "${downloadedCopy}"`);

// A document that doesn't exist: a typed refusal to handle, not a crash.
try {
  await ps.documents.get({ path: { id: crypto.randomUUID() } });
} catch (error) {
  if (!(error instanceof PaperStackError && error.code === 'document_not_found')) throw error;
  console.log(`Asking for a missing document answers ${String(error.status)} ${error.code}`);
}
