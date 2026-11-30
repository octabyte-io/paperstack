import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { fileFromPath } from '@octabyte-io/paperstack-api-client/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allOf, bytesOf, startClientHarness } from '../testing/api-client.js';
import { sample } from '../testing/samples.js';

/** The folder named `name` at the top, made when there is none, as the example script does. */
async function findOrMakeFolder(ps: PaperStack, name: string) {
  const { items } = await ps.folders.list();
  return (
    items.find((folder) => folder.parentId === null && folder.name === name) ??
    (await ps.folders.create({ body: { name, parentId: null } }))
  );
}

/** The tag named `name`, made when there is none, as the example script does. */
async function findOrMakeTag(ps: PaperStack, name: string) {
  const { items } = await ps.tags.list({ query: { name } });
  return items[0] ?? (await ps.tags.create({ body: { name } }));
}

describe('the demo flow through the api client with an access token', () => {
  let harness: Awaited<ReturnType<typeof startClientHarness>>;
  let ps: PaperStack;

  beforeAll(async () => {
    harness = await startClientHarness();
    ps = await harness.clientWith();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('files an invoice into Finance, tags it Paid, pages the folder and downloads it back', async () => {
    const invoice = await sample('pdf');
    const path = join(harness.folder, 'Invoice March.pdf');
    await writeFile(path, invoice);

    const finance = await findOrMakeFolder(ps, 'Finance');
    const paid = await findOrMakeTag(ps, 'Paid');
    const uploaded = await ps.documents.upload({
      query: { folder: finance.id },
      body: { file: await fileFromPath(path) },
    });
    await ps.documents.addTag({ path: { id: uploaded.id, tagId: paid.id } });

    expect(uploaded).toMatchObject({
      fileName: 'Invoice March.pdf',
      mimeType: 'application/pdf',
      sizeBytes: invoice.length,
      folder: { id: finance.id, name: 'Finance' },
    });
    const inFinance = await allOf(
      ps.paginate(ps.documents.list, { query: { folder: finance.id } }),
    );
    expect(inFinance).toMatchObject([{ id: uploaded.id, tags: [{ id: paid.id, name: 'Paid' }] }]);
    const download = await ps.documents.download({ path: { id: uploaded.id } });
    expect(download).toMatchObject({
      fileName: 'Invoice March.pdf',
      size: invoice.length,
      contentType: 'application/pdf',
    });
    expect((await bytesOf(download.body)).equals(invoice)).toBe(true);
  });

  it('finds Finance and Paid on a second run instead of making them again', async () => {
    const finance = await findOrMakeFolder(ps, 'Finance');
    const paid = await findOrMakeTag(ps, 'Paid');

    expect(await findOrMakeFolder(ps, 'Finance')).toMatchObject({ id: finance.id });
    expect(await findOrMakeTag(ps, 'paid')).toMatchObject({ id: paid.id });
    const { items: folders } = await ps.folders.list();
    expect(folders.filter((folder) => folder.name === 'Finance')).toHaveLength(1);
  });

  it('pages a folder across several pages, a page at a time or item by item', async () => {
    const archive = await ps.folders.create({ body: { name: 'Archive', parentId: null } });
    const file = new File([await sample('pdf')], 'Receipt.pdf', { type: 'application/pdf' });
    const ids: string[] = [];
    for (let count = 0; count < 3; count += 1) {
      const { id } = await ps.documents.upload({ query: { folder: archive.id }, body: { file } });
      ids.push(id);
    }
    const args = { query: { folder: archive.id, limit: 2 } };

    const pages = await allOf(ps.paginate.pages(ps.documents.list, args));
    const items = await allOf(ps.paginate(ps.documents.list, args));

    expect(pages.map((page) => page.length)).toEqual([2, 1]);
    expect(items.map((document) => document.id).toSorted()).toEqual(ids.toSorted());
  });
});
