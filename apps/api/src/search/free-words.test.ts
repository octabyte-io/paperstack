import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: quoted and negated free words', () => {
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

  /** The ids found by `words`, in any order. */
  const found = async (words: string) => (await calls.find(words)).sort();

  it('finds a quoted phrase in the names only with its words next to each other, in order', async () => {
    const together = await calls.add({ title: 'Annual report 2024', fileName: 'scan.pdf' });
    const punctuated = await calls.add({
      title: 'Notes',
      fileName: 'scan.pdf',
      description: 'The annual-report, final',
    });
    await calls.add({ title: 'Annual summary and report', fileName: 'scan.pdf' });
    await calls.add({ title: 'Report annual', fileName: 'scan.pdf' });

    expect(await found('"annual report"')).toEqual([together, punctuated].sort());
    expect(await found('"ANNUAL, report"')).toEqual([together, punctuated].sort());
  });

  it('finds a quoted phrase in the file text only with its words next to each other, in order', async () => {
    const together = await calls.add({ title: 'Scan one' });
    await calls.putText(together, 'Payment is due within net 30 days of the invoice.');
    const starts = await calls.add({ title: 'Scan two' });
    await calls.putText(starts, 'Terms: Net, 30-day payment.');
    const apart = await calls.add({ title: 'Scan three' });
    await calls.putText(apart, 'Net amount: 1,200. Pay within 30 days.');
    const reversed = await calls.add({ title: 'Scan four' });
    await calls.putText(reversed, 'Within 30 net days.');

    expect(await found('"net 30"')).toEqual([together, starts].sort());
    expect(await found('scan "net 30 days"')).toEqual([together]);
  });

  it('leaves out what a negated free word matches, beside other free words', async () => {
    const final = await calls.add({ title: 'Invoice March', fileName: 'scan.pdf' });
    const draft = await calls.add({ title: 'Invoice April draft', fileName: 'scan.pdf' });
    const draftInside = await calls.add({ title: 'Invoice May', fileName: 'scan.pdf' });
    await calls.putText(draftInside, 'DRAFT copy, not for payment.');
    const unread = await calls.add({ title: 'Invoice June', fileName: 'scan.pdf' });
    await calls.putFailedText(unread);

    expect(await found('invoice -draft')).toEqual([final, unread].sort());
    expect(await found('invoice -"april draft"')).toEqual([final, draftInside, unread].sort());
    expect(await found('invoice -"draft april"')).toEqual(
      [final, draft, draftInside, unread].sort(),
    );
    expect(await found('-draft invoice -june')).toEqual([final]);
  });

  it('leaves out what a negated free word matches alone with a key word, newest first', async () => {
    const older = await calls.add({ title: 'Receipt', createdAt: '2026-10-01T09:00:00Z' });
    const newer = await calls.add({ title: 'Statement', createdAt: '2026-10-02T09:00:00Z' });
    const invoice = await calls.add({ title: 'Invoice', createdAt: '2026-10-03T09:00:00Z' });
    await calls.add({ title: 'Untagged', createdAt: '2026-10-04T09:00:00Z' });
    await calls.tag('Paid', [older, newer, invoice]);

    expect(await calls.find('-invoice tag:paid')).toEqual([newer, older]);
  });

  it('searches a quoted word holding a colon as a plain word, never a key word', async () => {
    const reply = await calls.add({ title: 'Re: budget for 2025' });
    const typo = await calls.add({ title: 'Custmer acme notes' });
    await calls.add({ title: 'Budget' });

    expect(await found('"re:budget"')).toEqual([reply]);
    expect(await found('"custmer:acme"')).toEqual([typo]);
    const { status, body } = await calls.search(`q=${encodeURIComponent('"custmer:acme"')}`);
    expect(status).toBe(200);
    expect(body.words).toEqual([
      { kind: 'free', text: '"custmer:acme"', start: 0, end: 14, negated: false, quoted: true },
    ]);
  });

  it('runs an unclosed quote to the end of the words, without an error', async () => {
    const id = await calls.add({ title: 'Net 30 terms', fileName: 'scan.pdf' });
    await calls.add({ title: '30 net terms', fileName: 'scan.pdf' });

    const { status, body } = await calls.search(`q=${encodeURIComponent('terms "net 30')}`);
    expect(status).toBe(200);
    expect(body.items?.map((item) => item.id)).toEqual([id]);
    expect(body.words).toEqual([
      { kind: 'free', text: 'terms', start: 0, end: 5, negated: false, quoted: false },
      { kind: 'free', text: '"net 30', start: 6, end: 13, negated: false, quoted: true },
    ]);
  });

  it('echoes a negated quoted free word as negated and quoted', async () => {
    await calls.add({ title: 'Invoice' });

    const { body } = await calls.search(`q=${encodeURIComponent('invoice -"annual report"')}`);
    expect(body.words).toEqual([
      { kind: 'free', text: 'invoice', start: 0, end: 7, negated: false, quoted: false },
      { kind: 'free', text: '-"annual report"', start: 8, end: 24, negated: true, quoted: true },
    ]);
  });
});
