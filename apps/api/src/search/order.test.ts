import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: best matches first', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('puts a title match above a file name match, above a description match', async () => {
    // The newest is the weakest match, so newest-first alone would get the order wrong.
    const inTitle = await calls.add({
      title: 'Lease agreement',
      fileName: 'scan_0042.pdf',
      createdAt: '2026-10-01T09:00:00Z',
    });
    const inFileName = await calls.add({
      title: 'Scan',
      fileName: 'lease.pdf',
      createdAt: '2026-10-02T09:00:00Z',
    });
    const inDescription = await calls.add({
      title: 'Scan',
      fileName: 'scan_0043.pdf',
      description: 'The new lease',
      createdAt: '2026-10-03T09:00:00Z',
    });

    expect(await calls.find('lease')).toEqual([inTitle, inFileName, inDescription]);
  });

  it('puts a word that starts with the search word above one holding it inside', async () => {
    const annualReport = await calls.add({
      title: 'Annual report',
      fileName: 'annual.pdf',
      createdAt: '2026-10-03T09:00:00Z',
    });
    const portInvoice = await calls.add({
      title: 'Port invoice',
      fileName: 'invoice.pdf',
      createdAt: '2026-10-01T09:00:00Z',
    });
    const portable = await calls.add({
      title: 'Portable heater manual',
      fileName: 'heater.pdf',
      createdAt: '2026-10-02T09:00:00Z',
    });

    // A whole word and a word start rank the same, so the newer of them comes first.
    expect(await calls.find('port')).toEqual([portable, portInvoice, annualReport]);
  });

  it('puts the newest upload first among equally good matches, then the highest id', async () => {
    const older = await calls.add({ title: 'Invoice March', createdAt: '2026-10-01T09:00:00Z' });
    const newer = await calls.add({ title: 'Invoice April', createdAt: '2026-10-03T09:00:00Z' });
    const tied = [
      await calls.add({ title: 'Invoice May', createdAt: '2026-10-02T09:00:00Z' }),
      await calls.add({ title: 'Invoice June', createdAt: '2026-10-02T09:00:00Z' }),
    ];

    expect(await calls.find('invoice')).toEqual([newer, ...tied.sort().reverse(), older]);
  });

  it('walks the cursor over mixed ranks and ties, showing every result exactly once', async () => {
    const best: string[] = [];
    // Best first: title word starts, file name word starts, description word starts, then matches
    // only inside a word. Weaker groups are newer, so newest-first alone would get it wrong; in
    // each group two documents tie on created date.
    for (const [index, names] of [
      { title: 'Tax return' },
      { title: 'Scan', fileName: 'tax.pdf' },
      { title: 'Scan', fileName: 'scan.pdf', description: 'Tax papers' },
      { title: 'Syntax notes', fileName: 'notes.pdf' },
    ].entries()) {
      const at = (second: number) =>
        new Date(Date.UTC(2026, 9, 1 + index, 9, 0, second)).toISOString();
      const oldest = await calls.add({ ...names, createdAt: at(0) });
      const tied = [
        await calls.add({ ...names, createdAt: at(1) }),
        await calls.add({ ...names, createdAt: at(1) }),
      ];
      best.push(...tied.sort().reverse(), oldest);
    }
    await calls.add({ title: 'Invoice' });

    const seen: string[] = [];
    let query = 'q=tax&limit=2';
    let cursor = '';
    for (;;) {
      const { status, body } = await calls.search(query);
      expect(status).toBe(200);
      seen.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) break;
      cursor = String(body.nextCursor);
      query = `q=tax&limit=2&cursor=${cursor}`;
    }

    expect(seen).toEqual(best);
    expect(await calls.search(`q=taxes&limit=2&cursor=${cursor}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it('puts any match in the name or description above a match only in the file text', async () => {
    // The text-only match is the newest and says the word most often.
    const insideName = await calls.add({
      title: 'Syntax notes',
      createdAt: '2026-10-01T09:00:00Z',
    });
    await calls.putText(insideName, 'Nothing to see.');
    const description = await calls.add({
      title: 'Scan',
      description: 'Tax papers',
      createdAt: '2026-10-02T09:00:00Z',
    });
    const textOnly = await calls.add({ title: 'Scan', createdAt: '2026-10-03T09:00:00Z' });
    await calls.putText(textOnly, 'Tax tax tax.');

    expect(await calls.find('tax')).toEqual([description, insideName, textOnly]);
  });

  it('orders text-only matches by how well the text matches, then newest first', async () => {
    const often = await calls.add({ title: 'Scan', createdAt: '2026-10-01T09:00:00Z' });
    await calls.putText(often, 'Termination. The termination clause covers termination.');
    const once = await calls.add({ title: 'Scan', createdAt: '2026-10-02T09:00:00Z' });
    await calls.putText(
      once,
      `${'Long letter about many other things. '.repeat(40)}One termination.`,
    );
    const tied = [
      await calls.add({ title: 'Scan', createdAt: '2026-10-03T09:00:00Z' }),
      await calls.add({ title: 'Scan', createdAt: '2026-10-03T09:00:00Z' }),
    ].sort();
    for (const id of tied) await calls.putText(id, 'Termination of the lease.');

    expect(await calls.find('termination')).toEqual([often, ...tied.reverse(), once]);
  });

  it('walks the cursor across name and text-only matches, showing every result exactly once', async () => {
    const at = (day: number, second: number) =>
      new Date(Date.UTC(2026, 9, day, 9, 0, second)).toISOString();
    // Best first: a title match, a match inside a word of the title, then text-only matches by
    // how often the text says it. Weaker groups are newer; in each group two tie on created date.
    const best: string[] = [];
    for (const [index, { names, text }] of [
      { names: { title: 'Tax return' }, text: undefined },
      { names: { title: 'Syntax notes' }, text: undefined },
      { names: { title: 'Scan' }, text: 'Tax tax tax.' },
      { names: { title: 'Scan' }, text: `${'Other words here. '.repeat(30)}Tax.` },
    ].entries()) {
      const add = async (second: number) => {
        const id = await calls.add({ ...names, createdAt: at(1 + index, second) });
        if (text !== undefined) await calls.putText(id, text);
        return id;
      };
      const oldest = await add(0);
      const tied = [await add(1), await add(1)];
      best.push(...tied.sort().reverse(), oldest);
    }
    const unread = await calls.add({ title: 'Scan', createdAt: at(9, 0) });
    await calls.putText(unread, 'Nothing to see.');

    const seen: string[] = [];
    let query = 'q=tax&limit=2';
    for (;;) {
      const { status, body } = await calls.search(query);
      expect(status).toBe(200);
      seen.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) break;
      query = `q=tax&limit=2&cursor=${String(body.nextCursor)}`;
    }

    expect(seen).toEqual(best);
  });
});
