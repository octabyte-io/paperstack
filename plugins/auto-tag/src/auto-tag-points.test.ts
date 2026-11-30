// Auto-tag's points on PaperStack's pages, tested on the SDK's test environment as a plugin author
// tests theirs: the history tab's and fact line's calls, its settings section's calls (run from the
// settings page, on no document) and its Re-tag list action on a selection.
import { describe, expect, it } from 'vitest';

import { taggedDocuments } from './data/tagged-documents.js';
import {
  keepRecords,
  newVersion,
  putTags,
  records,
  slow,
  startAutoTag,
  tagsOn,
  upload,
} from '../testing/auto-tag.js';

const anyDate = expect.any(String) as string;

describe('auto-tag’s history and facts', slow, () => {
  it('history lists every tag it added across versions, newest first', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Scan.pdf');
    await ps.settle();
    await newVersion(ps, documentId, 'Scan.png', 'image/png');
    await ps.settle();
    expect(await ps.plugin.call('history', { documentId, as: ps.person })).toEqual({
      records: [
        { versionNumber: 2, tagName: 'Image', reason: 'File type is Image', taggedAt: anyDate },
        { versionNumber: 1, tagName: 'PDF', reason: 'File type is PDF', taggedAt: anyDate },
      ],
    });
  });

  it('history answers the latest 100 records, and none for a document it never tagged', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Many.pdf');
    const untouched = await upload(ps, 'Site.html', 'text/html');
    await ps.settle();
    await ps.db.delete(taggedDocuments);
    await keepRecords(ps, documentId, 101);
    const { records: listed } = (await ps.plugin.call('history', {
      documentId,
      as: ps.person,
    })) as { records: { tagName: string }[] };
    expect(listed).toHaveLength(100);
    expect([listed[0]?.tagName, listed[99]?.tagName]).toEqual(['Tag 101', 'Tag 2']);
    expect(await ps.plugin.call('history', { documentId: untouched, as: ps.person })).toEqual({
      records: [],
    });
  });

  it('facts names the tags it added, oldest first and once each, a tag removed by hand too', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Scan.pdf');
    await ps.settle();
    await newVersion(ps, documentId, 'Scan.doc', 'application/msword');
    await ps.settle();
    const pdf = (await ps.person.documents.get({ path: { id: documentId } })).tags.find(
      (tag) => tag.name === 'PDF',
    );
    await ps.person.documents.removeTag({ path: { id: documentId, tagId: pdf?.id ?? '' } });
    await newVersion(ps, documentId, 'Scan again.pdf', 'application/pdf');
    await ps.settle();
    expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({
      tagged: 'PDF, Word',
    });
  });

  it('facts hides its line for a document it never tagged', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Site.html', 'text/html');
    await ps.settle();
    expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({ tagged: null });
  });

  it('facts keeps its line to one line of at most 200 characters, however many tags it added', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Many.pdf');
    await ps.settle();
    await ps.db.delete(taggedDocuments);
    await keepRecords(ps, documentId, 60);
    const { tagged } = await ps.plugin.facts(documentId, { as: ps.person });
    expect(Array.from(tagged ?? '').length).toBeLessThanOrEqual(200);
  });
});

describe('auto-tag’s settings section calls', slow, () => {
  it('rules previews each group for the Owner and Admins: file types, tag, colour, count', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false, wordTag: 'Letters' } });
    await ps.person.tags.create({ body: { name: 'Letters', color: 'teal' } });
    await ps.plugin.call('retag', { documentId: await upload(ps, 'A.pdf'), as: ps.person });
    await ps.plugin.call('retag', { documentId: await upload(ps, 'B.pdf'), as: ps.person });
    const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });
    const group = (
      key: string,
      label: string,
      fileTypes: string,
      tagName: string,
      color: string,
      added = 0,
    ) => ({ group: key, label, fileTypes, tagName, color, added });
    const expected = {
      tagByFileType: false,
      groups: [
        group('pdf', 'PDF', '.pdf', 'PDF', 'red', 2),
        group('image', 'Image', 'any image', 'Image', 'purple'),
        group('word', 'Word', '.doc, .docx, .odt', 'Letters', 'teal'),
        group('spreadsheet', 'Spreadsheet', '.xls, .xlsx, .ods, .csv', 'Spreadsheet', 'green'),
        group('text', 'Text', '.txt, .md', 'Text', 'gray'),
      ],
    };
    expect(await ps.plugin.call('rules', { where: 'settings', as: ps.person })).toEqual(expected);
    expect(await ps.plugin.call('rules', { where: 'settings', as: admin })).toEqual(expected);
  });

  it('rules and clear-history are refused to a Member and a Viewer', async () => {
    await using ps = await startAutoTag();
    const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
    const viewer = await ps.addPerson({ name: 'Vera Vance', role: 'viewer' });
    for (const as of [member, viewer]) {
      for (const call of ['rules', 'clear-history']) {
        await expect(ps.plugin.call(call, { where: 'settings', as })).rejects.toMatchObject({
          status: 403,
          code: 'not_allowed',
        });
      }
    }
  });

  it('clear-history deletes only its own organization’s records, and the tags stay', async () => {
    await using ps = await startAutoTag();
    const documentId = await upload(ps, 'Invoice.pdf');
    await ps.settle();
    const elsewhere = ps.dbIn(crypto.randomUUID());
    await keepRecords(ps, crypto.randomUUID(), 1, elsewhere);
    expect(await ps.plugin.call('clear-history', { where: 'settings', as: ps.person })).toEqual({
      message: 'Cleared 1 record',
    });
    expect(await records(ps)).toEqual([]);
    expect(await records(ps, elsewhere)).toHaveLength(1);
    expect(await tagsOn(ps, documentId)).toEqual(['PDF']);
    expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({ tagged: null });
  });
});

describe('auto-tag’s Re-tag list action', slow, () => {
  it('tags exactly the selected documents for a Member, while tagging new ones is switched off', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });
    const pdf = await upload(ps, 'Invoice.pdf');
    const notes = await upload(ps, 'Notes.txt', 'text/plain');
    const left = await upload(ps, 'Left.pdf');
    const run = await ps.plugin.startListAction('retag-many', {
      documentIds: [pdf, notes],
      by: member,
    });
    await ps.settle();
    expect([await tagsOn(ps, pdf), await tagsOn(ps, notes), await tagsOn(ps, left)]).toEqual([
      ['PDF'],
      ['Text'],
      [],
    ]);
    expect(ps.jobRuns()).toMatchObject([
      {
        id: run.id,
        job: 'tag-existing',
        startedHow: 'list_action',
        startedBy: { name: 'Max Mill' },
        input: {},
        items: [pdf, notes],
        status: 'finished',
        doneCount: 2,
      },
    ]);
    expect(ps.apiCalls.filter((call) => call.path === '/api/v1/documents')).toEqual([]);
  });

  it('fails only the item of a selected document that has the most tags allowed', async () => {
    await using ps = await startAutoTag({ settings: { tagByFileType: false } });
    const full = await upload(ps, 'Invoice.pdf');
    await putTags(
      ps,
      full,
      Array.from({ length: 50 }, (_, n) => `Tag ${String(n + 1)}`),
    );
    const notes = await upload(ps, 'Notes.txt', 'text/plain');
    await ps.plugin.startListAction('retag-many', { documentIds: [full, notes] });
    await ps.settle();
    expect(ps.jobRuns()).toMatchObject([
      { status: 'finished_with_failures', doneCount: 1, failedItems: [{ item: full }] },
    ]);
    expect(await records(ps)).toMatchObject([{ documentId: notes, tagName: 'Text' }]);
  });

  it('is refused to a Viewer, and on a document plugins can’t see, starting nothing', async () => {
    await using ps = await startAutoTag();
    const viewer = await ps.addPerson({ name: 'Vera Vance', role: 'viewer' });
    const pdf = await upload(ps, 'Invoice.pdf');
    const salary = await upload(ps, 'Salary.pdf');
    await ps.person.access.setDocumentLimited({ path: { id: salary }, body: { limited: true } });
    await ps.settle();
    const before = ps.jobRuns().length;
    await expect(
      ps.plugin.startListAction('retag-many', { documentIds: [pdf], by: viewer }),
    ).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    await expect(
      ps.plugin.startListAction('retag-many', { documentIds: [pdf, salary] }),
    ).rejects.toMatchObject({ status: 404, code: 'document_not_found' });
    expect(ps.jobRuns()).toHaveLength(before);
  });
});
