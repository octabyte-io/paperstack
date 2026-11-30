// Auto-tag's tests, as a plugin author writes theirs: on the SDK's test environment, with a few
// small helpers of its own (in ../testing/auto-tag.ts), then short stories of "set up, settle,
// check". Its real migrations run on PGlite, so the records are read back from its own table.
import { describe, expect, it } from 'vitest';

import {
  newVersion,
  putTags,
  records,
  slow,
  startAutoTag,
  tagsOn,
  upload,
} from '../testing/auto-tag.js';

/** PaperStack's words for a call outside the plugin's scopes. */
const lacks = (scope: string) => `This access token doesn't have the \`${scope}\` scope.`;

const fifty = Array.from({ length: 50 }, (_, n) => `Tag ${String(n + 1)}`);
/** Why tag `tagId` can't be added to document `documentId`, naming both by id only. */
const tooManyTags = (tagId: string, documentId: string) =>
  `Can’t add tag ${tagId} to document ${documentId}: it already has the most tags a document may have`;

/** The id of the tag named `name`. */
const tagIdOf = async (ps: Awaited<ReturnType<typeof startAutoTag>>, name: string) =>
  (await ps.person.tags.list()).items.find((tag) => tag.name === name)?.id ?? '';

describe('auto-tag by file type', slow, () => {
  it.each([
    ['application/pdf', 'PDF'],
    ['image/jpeg', 'Image'],
    ['image/heic', 'Image'],
    ['application/msword', 'Word'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
    ['application/vnd.oasis.opendocument.text', 'Word'],
    ['application/vnd.ms-excel', 'Spreadsheet'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Spreadsheet'],
    ['text/csv', 'Spreadsheet'],
    ['text/plain', 'Text'],
    ['text/markdown', 'Text'],
  ])('tags a new %s document %s', async (type, tag) => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'File', type);
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual([tag]);
  });

  it.each(['text/html', 'application/zip', 'video/mp4', 'application/octet-stream'])(
    'gives a %s document no tag, only reading it',
    async (type) => {
      await using ps = await startAutoTag();
      const id = await upload(ps, 'File', type);
      await ps.settle();
      expect(ps.apiCalls.map((call) => `${call.method} ${call.path}`)).toEqual([
        `GET /api/v1/documents/${id}`,
      ]);
      expect(ps.log).toEqual([]);
    },
  );

  it('creates a missing tag in its fixed color, and logs the tag it added by ids only', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    expect((await ps.person.tags.list()).items).toMatchObject([{ name: 'PDF', color: 'red' }]);
    const message = `Added tag ${await tagIdOf(ps, 'PDF')} to document ${id}`;
    expect(ps.log).toEqual([{ level: 'info', message }]);
    expect(JSON.stringify(ps.log)).not.toMatch(/Invoice|PDF/);
  });

  it('gives each type its own fixed color', async () => {
    await using ps = await startAutoTag();
    for (const type of ['application/pdf', 'image/png', 'application/msword', 'text/csv'])
      await upload(ps, 'File', type);
    await upload(ps, 'Notes.md', 'text/markdown');
    await ps.settle();
    const tags = (await ps.person.tags.list()).items.map((tag) => `${tag.name} ${tag.color}`);
    expect(tags.sort()).toEqual([
      'Image purple',
      'PDF red',
      'Spreadsheet green',
      'Text gray',
      'Word blue',
    ]);
  });

  it('reuses a tag with the same name in any case, making none', async () => {
    await using ps = await startAutoTag();
    await ps.person.tags.create({ body: { name: 'pdf', color: 'teal' } });
    const id = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual(['pdf']);
    expect((await ps.person.tags.list()).items).toHaveLength(1);
  });

  it('only adds tags, keeping those the document has', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Invoice.pdf');
    await putTags(ps, id, ['Paid']);
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual(['PDF', 'Paid']);
  });

  it('makes one PDF tag when two PDFs race to make it', async () => {
    await using ps = await startAutoTag();
    const first = await upload(ps, 'Invoice.pdf');
    const second = await upload(ps, 'Receipt.pdf');
    await ps.settle();
    expect([await tagsOn(ps, first), await tagsOn(ps, second)]).toEqual([['PDF'], ['PDF']]);
    expect((await ps.person.tags.list()).items.map((tag) => tag.name)).toEqual(['PDF']);
    expect(ps.failedEvents).toEqual([]);
  });
});

describe('auto-tag on new versions', slow, () => {
  it('tags a new version by the file type it has now, adding nothing twice', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Scan.pdf');
    await ps.settle();
    await newVersion(ps, id, 'Scan v2.pdf', 'application/pdf');
    await newVersion(ps, id, 'Scan.png', 'image/png');
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual(['Image', 'PDF']);
    expect(ps.log.map((line) => line.message)).toEqual([
      `Added tag ${await tagIdOf(ps, 'PDF')} to document ${id}`,
      `Added tag ${await tagIdOf(ps, 'Image')} to document ${id}`,
    ]);
  });

  it('tags a restored version by its file type again', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Scan.pdf');
    await ps.settle();
    await newVersion(ps, id, 'Scan.png', 'image/png');
    await ps.settle();
    const pdf = (await ps.person.documents.get({ path: { id } })).tags.find(
      (t) => t.name === 'PDF',
    );
    await ps.person.documents.removeTag({ path: { id, tagId: pdf?.id ?? '' } });
    await ps.person.versions.restore({ path: { id, number: '1' } });
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual(['Image', 'PDF']);
  });
});

describe('auto-tag when PaperStack refuses', slow, () => {
  it('ends quietly when the document went to the trash first', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Invoice.pdf');
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.settle();
    expect(ps.failedEvents).toEqual([]);
    expect(ps.log).toEqual([]);
  });

  it.each([
    [['documents:write'], 'tags:write'],
    [['documents:read', 'tags:write'], 'documents:write'],
  ])('gives up at once with scopes %j, lacking %s', async (scopes, missing) => {
    await using ps = await startAutoTag({ scopes });
    await upload(ps, 'Invoice.pdf');
    await ps.settle();
    expect(ps.failedEvents.map(({ tries, error }) => [tries, error])).toEqual([
      [1, `Can’t tag the document by its file type: ${lacks(missing)}`],
    ]);
  });

  it('gives up at once when the document has the most tags allowed', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Invoice.pdf');
    await putTags(ps, id, fifty);
    await ps.settle();
    expect(ps.failedEvents).toMatchObject([
      { tries: 1, error: tooManyTags(await tagIdOf(ps, 'PDF'), id) },
    ]);
    expect(await records(ps)).toEqual([]);
  });
});

describe('auto-tag’s records', slow, () => {
  it('records each tag it adds: the document, the tag, why, and the version tagged', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Scan.pdf');
    await ps.settle();
    await newVersion(ps, id, 'Scan.png', 'image/png');
    await ps.settle();
    expect(await records(ps)).toEqual([
      { documentId: id, tagName: 'PDF', reason: 'File type is PDF', versionNumber: 1 },
      { documentId: id, tagName: 'Image', reason: 'File type is Image', versionNumber: 2 },
    ]);
  });

  it('records the name of a tag it reused, and nothing when it added no tag', async () => {
    await using ps = await startAutoTag();
    await ps.person.tags.create({ body: { name: 'pdf' } });
    const id = await upload(ps, 'Invoice.pdf');
    await upload(ps, 'Page.html', 'text/html');
    await ps.settle();
    expect(await records(ps)).toMatchObject([{ documentId: id, tagName: 'pdf' }]);
  });

  it('forgets a document deleted for good, keeping the others', async () => {
    await using ps = await startAutoTag();
    const gone = await upload(ps, 'Invoice.pdf');
    const kept = await upload(ps, 'Notes.txt', 'text/plain');
    await ps.settle();
    await ps.person.documents.moveToTrash({ path: { id: gone } });
    await ps.person.trash.deleteDocumentForGood({ path: { id: gone } });
    await ps.settle();
    expect(await records(ps)).toMatchObject([{ documentId: kept, tagName: 'Text' }]);
  });

  it('keeps its rows to its own organization', async () => {
    await using ps = await startAutoTag();
    await upload(ps, 'Invoice.pdf');
    await ps.settle();
    expect(await records(ps)).toHaveLength(1);
    expect(await records(ps, ps.dbIn(crypto.randomUUID()))).toEqual([]);
  });

  it('tries again when its database fails, and gives the event up after the last try', async () => {
    await using ps = await startAutoTag();
    ps.failDatabase(new Error('Connection terminated unexpectedly'));
    await upload(ps, 'Invoice.pdf');
    await ps.settle();
    expect(ps.failedEvents).toMatchObject([{ error: 'Connection terminated unexpectedly' }]);
    expect(ps.failedEvents[0]?.tries).toBeGreaterThan(1);
  });

  it('keeps the record when writing it failed and the event is tried again later', async () => {
    await using ps = await startAutoTag();
    ps.failDatabase(new Error('Connection terminated unexpectedly'));
    const id = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    ps.failDatabase();
    for (const { event } of ps.failedEvents) await ps.sendEvent(event);
    expect(await tagsOn(ps, id)).toEqual(['PDF']);
    expect(await records(ps)).toMatchObject([{ documentId: id, tagName: 'PDF' }]);
  });
});

describe('auto-tag’s settings', slow, () => {
  it('uses a renamed tag from the next upload on, made in its group’s color', async () => {
    await using ps = await startAutoTag();
    const before = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    await ps.plugin.saveSettings({ pdfTag: 'Scans' });
    const after = await upload(ps, 'Scan.pdf');
    await ps.settle();
    expect([await tagsOn(ps, before), await tagsOn(ps, after)]).toEqual([['PDF'], ['Scans']]);
    expect((await ps.person.tags.list()).items.map((tag) => tag.color)).toEqual(['red', 'red']);
  });

  it.each([
    ['imageTag', 'image/png', 'Photos'],
    ['wordTag', 'application/msword', 'Letters'],
    ['spreadsheetTag', 'text/csv', 'Sheets'],
    ['textTag', 'text/plain', 'Notes'],
  ])('names the tag by %s', async (key, type, name) => {
    await using ps = await startAutoTag({ settings: { [key]: name } });
    const id = await upload(ps, 'File', type);
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual([name]);
  });

  it('trims and squeezes a tag name’s spaces, all spaces meaning the default', async () => {
    await using ps = await startAutoTag({
      settings: { pdfTag: '  Paid   bills ', textTag: '   ' },
    });
    const spaced = await upload(ps, 'Invoice.pdf');
    const blank = await upload(ps, 'Notes.txt', 'text/plain');
    await ps.settle();
    expect([await tagsOn(ps, spaced), await tagsOn(ps, blank)]).toEqual([['Paid bills'], ['Text']]);
  });

  it('does nothing while switched off: no call, no record, no log line', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const id = await upload(ps, 'Invoice.pdf');
    await newVersion(ps, id, 'Scan.png', 'image/png');
    await ps.settle();
    expect([ps.apiCalls, await records(ps), ps.log]).toEqual([[], [], []]);
  });

  it('still forgets a document deleted for good while switched off', async () => {
    await using ps = await startAutoTag();
    const id = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    await ps.plugin.saveSettings({ tagByFileType: false });
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id } });
    await ps.settle();
    expect(await records(ps)).toEqual([]);
  });
});

describe('auto-tag’s Tag existing documents', slow, () => {
  it('tags each document already here, while tagging new ones is switched off', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const pdf = await upload(ps, 'Invoice.pdf');
    const page = await upload(ps, 'Site.html', 'text/html');
    await ps.plugin.pressCommand('tag-existing');
    await ps.settle();
    expect([await tagsOn(ps, pdf), await tagsOn(ps, page)]).toEqual([['PDF'], []]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', startedBy: { name: 'Omar Ali' } }]);
  });

  it('lists every document, page after page', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    for (let n = 0; n < 201; n++) await upload(ps, `File ${String(n)}.txt`, 'text/plain');
    await ps.plugin.pressCommand('tag-existing');
    await ps.settle();
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', itemCount: 201, doneCount: 201 }]);
    expect(ps.apiCalls.filter((call) => call.path === '/api/v1/documents')).toHaveLength(3);
  });

  it('is harmless to run twice: one tag and one record', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const id = await upload(ps, 'Invoice.pdf');
    await ps.plugin.pressCommand('tag-existing');
    await ps.settle();
    await ps.plugin.pressCommand('tag-existing');
    await ps.settle();
    expect(await tagsOn(ps, id)).toEqual(['PDF']);
    expect(await records(ps)).toHaveLength(1);
  });

  it('fails the item of a document that has the most tags allowed, and tags the rest', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const full = await upload(ps, 'Invoice.pdf');
    await putTags(ps, full, fifty);
    await upload(ps, 'Notes.txt', 'text/plain');
    await ps.plugin.pressCommand('tag-existing');
    await ps.settle();
    expect(ps.jobRuns()).toMatchObject([
      {
        status: 'finished_with_failures',
        doneCount: 1,
        failedItems: [{ item: full, error: tooManyTags(await tagIdOf(ps, 'PDF'), full) }],
      },
    ]);
  });
});

describe('auto-tag’s calls', slow, () => {
  it('Re-tag tags a PDF with tagging switched off, records it and says so', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const documentId = await upload(ps, 'Invoice.pdf');
    expect(await ps.plugin.call('retag', { documentId, as: ps.person })).toEqual({
      message: 'Tagged PDF',
    });
    expect(await records(ps)).toMatchObject([{ documentId, tagName: 'PDF' }]);
  });

  it('Re-tag uses the settings’ name, and says when the tag is there already', async () => {
    await using ps = await startAutoTag({ settings: { textTag: 'Notes' } });
    const documentId = await upload(ps, 'Notes.txt', 'text/plain');
    await ps.settle();
    expect(await ps.plugin.call('retag', { documentId, as: ps.person })).toEqual({
      message: 'Already tagged Notes',
    });
  });

  it('Re-tag adds nothing to a file type it has no tag for, and says so', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Site.html', 'text/html');
    const answer = await ps.plugin.call('retag', { documentId, as: ps.person });
    expect(answer).toEqual({ message: 'No file-type tag fits this file' });
  });

  it('reason answers the tag it added for the file as it is now, and why', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Scan.pdf');
    await ps.settle();
    const reason = () => ps.plugin.call('reason', { documentId, as: ps.person });
    expect(await reason()).toEqual({ tag: 'PDF', reason: 'File type is PDF' });
    await ps.plugin.saveSettings({ tagByFileType: false });
    await newVersion(ps, documentId, 'Scan.png', 'image/png');
    expect(await reason()).toEqual({ tag: null, reason: null });
  });
});
