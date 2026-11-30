// File PDFs into a folder's tests, as a plugin author writes theirs: on the SDK's test environment,
// with a few small helpers of its own (in ../testing/pdf-folder.ts), then short stories of "set up,
// settle, check". The Owner tags documents as Auto-tag would; the test environment counts the
// Auto-tag it needs as running.
import { describe, expect, it } from 'vitest';

import {
  addFolder,
  folderOf,
  folderPaths,
  movesOf,
  overriding,
  refusal,
  startPdfFolder,
  tag,
  untag,
  upload,
} from '../testing/pdf-folder.js';

/** The line of moving document `id` into a folder: by ids only, never its file name or the folder's. */
const moved = (id: string) => ({
  level: 'info',
  message: expect.stringMatching(
    new RegExp(`^Moved document ${id} into folder [\\da-f-]+$`),
  ) as string,
});

describe('File PDFs into a folder', () => {
  it('moves a document tagged PDF into the PDFs folder there is', async () => {
    await using ps = await startPdfFolder();
    await addFolder(ps, 'PDFs');
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderOf(ps, id)).toBe('PDFs');
    expect(await folderPaths(ps)).toEqual(['top/PDFs']);
    expect(ps.log).toEqual([moved(id)]);
  });

  it('makes the PDFs folder at the top when it is missing', async () => {
    await using ps = await startPdfFolder();
    await addFolder(ps, 'Invoices');
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderPaths(ps)).toEqual(['top/Invoices', 'top/PDFs']);
    expect(await folderOf(ps, id)).toBe('PDFs');
  });

  it('finds the folder ignoring case, and never takes one inside another folder', async () => {
    await using ps = await startPdfFolder();
    await addFolder(ps, 'PDFs', await addFolder(ps, 'Archive'));
    await addFolder(ps, 'pdfs');
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderPaths(ps)).toEqual(['Archive/PDFs', 'top/Archive', 'top/pdfs']);
    expect(await folderOf(ps, id)).toBe('pdfs');
  });

  it('uses the folder another caller made first while it was making one', async () => {
    let made = false;
    await using ps = await startPdfFolder({
      change: (api) =>
        overriding(api, 'folders', {
          create: async (options) => {
            if (!made) {
              made = true;
              await addFolder(ps, 'PDFs');
            }
            return api.folders.create(options);
          },
        }),
    });
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderPaths(ps)).toEqual(['top/PDFs']);
    expect(await folderOf(ps, id)).toBe('PDFs');
    expect(ps.failedEvents).toEqual([]);
  });

  it('ignores every other tag', async () => {
    await using ps = await startPdfFolder();
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'Paid');
    await ps.settle();

    expect(await folderOf(ps, id)).toBeNull();
    expect(await folderPaths(ps)).toEqual([]);
    expect(ps.log).toEqual([]);
  });

  it('takes the tag name ignoring case, as PaperStack names tags', async () => {
    await using ps = await startPdfFolder();
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'pdf');
    await ps.settle();

    expect(await folderOf(ps, id)).toBe('PDFs');
  });

  it('honours the tag and folder names its settings give, trimmed', async () => {
    await using ps = await startPdfFolder({
      settings: { tagName: ' Scans ', folderName: ' Scanned papers ' },
    });
    const scan = await upload(ps, 'Scan.pdf');

    await tag(ps, scan, 'PDF');
    await ps.settle();
    expect(await folderOf(ps, scan)).toBeNull();

    await tag(ps, scan, 'Scans');
    await ps.settle();
    expect(await folderPaths(ps)).toEqual(['top/Scanned papers']);
    expect(await folderOf(ps, scan)).toBe('Scanned papers');
  });

  it('leaves a document already in the folder as it is', async () => {
    await using ps = await startPdfFolder();
    const id = await upload(ps, 'Invoice.pdf');
    await tag(ps, id, 'PDF');
    await ps.settle();

    await untag(ps, id, 'PDF');
    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderOf(ps, id)).toBe('PDFs');
    expect(movesOf(ps)).toHaveLength(1);
    expect(ps.log).toEqual([moved(id)]);
  });

  it('does nothing once the tag is off the document again', async () => {
    await using ps = await startPdfFolder();
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await untag(ps, id, 'PDF');
    await ps.settle();

    expect(await folderOf(ps, id)).toBeNull();
    expect(await folderPaths(ps)).toEqual([]);
  });

  it('ends quietly when the document is gone or in the trash', async () => {
    await using ps = await startPdfFolder();
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.settle();

    expect(ps.failedEvents).toEqual([]);
    expect(await folderPaths(ps)).toEqual([]);
  });

  // A plugin never hears of a limited document, so the test environment can't refuse its move:
  // the refusal is made up, as the api-client throws it.
  it('gives up when PaperStack refuses the move for good, naming why', async () => {
    await using ps = await startPdfFolder({
      change: (api) =>
        overriding(api, 'documents', {
          update: () =>
            Promise.reject(
              refusal('people_would_lose_access', 'The move would take people off a document.'),
            ),
        }),
    });
    const id = await upload(ps, 'Contract.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(ps.failedEvents).toMatchObject([
      {
        tries: 1,
        error: expect.stringMatching(
          new RegExp(
            `^Can’t move document ${id} into folder [\\da-f-]+: The move would take people off a document\\.$`,
          ),
        ) as string,
      },
    ]);
    expect(await folderOf(ps, id)).toBeNull();
  });

  it('gives up when a scope is missing', async () => {
    await using ps = await startPdfFolder({ scopes: ['documents:write'] });
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(ps.failedEvents).toMatchObject([
      {
        tries: 1,
        error:
          "Can’t file the document into its folder: This access token doesn't have the `folders:write` scope.",
      },
    ]);
  });

  it('throws anything else, so PaperStack tries again later', async () => {
    await using ps = await startPdfFolder({
      change: (api) =>
        overriding(api, 'folders', {
          list: () => Promise.reject(new Error('PaperStack isn’t answering')),
        }),
    });
    const id = await upload(ps, 'Invoice.pdf');

    await tag(ps, id, 'PDF');
    await ps.settle();

    expect(ps.failedEvents).toMatchObject([{ error: 'PaperStack isn’t answering' }]);
    expect(ps.failedEvents[0]?.tries).toBeGreaterThan(1);
  });
});
