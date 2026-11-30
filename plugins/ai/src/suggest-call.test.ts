// AI's `suggest` call ("Suggest with AI", "Suggest again"), on the SDK's test environment against
// the fake AI server: a person who may edit a document asks AI for suggestions on its current
// version, whatever "Suggest for new uploads" is; each check that fails answers its plain sentence
// and changes nothing. Its word check takes real words from the file text or from OCR's plugin
// text.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  decide,
  fakeSettings,
  newVersion,
  slow,
  startAi,
  suggest,
  suggestionsByKind,
  suggestionsOf,
  upload,
  uploadPicture,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { aiRuns } from './data/ai-runs.js';

const answer = {
  title: 'Invoice 1042 from Acme Corporation',
  description: 'Acme Corporation invoice 1042 for 1,200.00 EUR.',
  tags: [],
};

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The user message of the `index`th request the fake got. */
const sentText = (index = 0) =>
  (JSON.parse(fake.received[index]?.body ?? '{}') as { messages: { content: string }[] })
    .messages[1]?.content;

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

/** AI on the fake with "Suggest for new uploads" off, so nothing starts by itself. */
const startQuiet = () =>
  startAi({ settings: { ...fakeSettings(fake.address), autoSuggest: false } });

/** Uploads an invoice and has its words read; answers its document id. */
async function readInvoice(ps: TestEnvironment): Promise<string> {
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, invoiceText);
  await ps.settle();
  return id;
}

describe('AI’s Suggest call', slow, () => {
  it('sends the current version’s text, even version 3’s, keyed by its id, started by the person', async () => {
    await using ps = await startQuiet();
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });
    const { user } = await omar.me.get();
    const id = await upload(ps, 'invoice-1042.pdf');
    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    await newVersion(ps, id, 'invoice-1042-v3.pdf');
    ps.setText(id, 'INVOICE 1042 corrected, version three');
    await ps.settle();
    expect(fake.received).toEqual([]);

    expect(await suggest(ps, id, omar)).toMatchObject({
      run: { state: 'waiting', versionNumber: 3 },
    });
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(sentText()).toContain('INVOICE 1042 corrected, version three');
    const { versionId } = await ps.person.documents.get({ path: { id } });
    expect(ps.jobRuns()).toMatchObject([
      {
        job: 'suggest',
        status: 'finished',
        input: {
          documentId: id,
          versionId,
          versionNumber: 3,
          startedHow: 'asked',
          startedBy: user.id,
        },
      },
    ]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done', versionNumber: 3 },
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
  });

  it('works with "Suggest for new uploads" off', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null });

    await suggest(ps, id);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(sentText()).toContain(invoiceText);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'done' } });
  });

  it('joins a press at the same moment: one run asks the provider', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);

    const answers = await Promise.allSettled([suggest(ps, id), suggest(ps, id)]);
    await ps.settle();

    expect(answers.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThan(0);
    expect(ps.jobRuns()).toHaveLength(1);
    expect(fake.received).toHaveLength(1);
  });

  it('offers itself again after a failed run: Suggest again runs anew', async () => {
    fake.answerInTurn('keyRefused', { answer });
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await readInvoice(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'failed' } });

    expect(await suggest(ps, id)).toMatchObject({
      run: { state: 'waiting', reason: null, finishedAt: null },
    });
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done' },
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
  });

  it('offers itself again after a run skipped in the trash, once the document is restored', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    await suggest(ps, id);
    await ps.db.update(aiRuns).set({ state: 'skipped' }).where(eq(aiRuns.documentId, id));

    await suggest(ps, id);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'done' } });
  });
});

describe('AI’s Suggest call on a document with suggestions', slow, () => {
  const newer = {
    title: 'Invoice 1042 from Acme Corporation, corrected',
    description: 'Acme Corporation invoice 1042 for 1,250.00 EUR.',
    tags: [],
  };

  /** AI set up on the fake, an invoice uploaded and suggested for; answers its document id. */
  async function suggestedInvoice(ps: TestEnvironment): Promise<string> {
    const id = await readInvoice(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done' },
      suggestions: [{ state: 'suggested' }, { state: 'suggested' }],
    });
    return id;
  }

  /** Each title and description suggestion of document `id`: its kind, value and state. */
  const rowsOf = async (ps: TestEnvironment, id: string) =>
    (
      (await suggestionsOf(ps, id)) as unknown as {
        suggestions: { kind: string; value: string; state: string }[];
      }
    ).suggestions.map(({ kind, value, state }) => ({ kind, value, state }));

  it('runs again, keeping waiting suggestions until the new answer replaces them', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    fake.answerWith({ answer: newer });

    expect(await suggest(ps, id)).toMatchObject({
      run: { state: 'waiting' },
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
    expect(await rowsOf(ps, id)).toEqual([
      { kind: 'title', value: answer.title, state: 'suggested' },
      { kind: 'description', value: answer.description, state: 'suggested' },
    ]);
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(await rowsOf(ps, id)).toEqual([
      { kind: 'title', value: newer.title, state: 'suggested' },
      { kind: 'description', value: newer.description, state: 'suggested' },
    ]);
  });

  it('never offers a decided value again', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    const { title, description } = await suggestionsByKind(ps, id);
    await decide(ps, id, {
      accept: [{ id: title.id, value: answer.title }],
      reject: [description.id],
    });

    await suggest(ps, id);
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(await rowsOf(ps, id)).toEqual([
      { kind: 'title', value: answer.title, state: 'accepted' },
      { kind: 'description', value: answer.description, state: 'rejected' },
    ]);
  });

  it('leaves the waiting suggestions in place when the new run fails', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    fake.answerWith('keyRefused');

    await suggest(ps, id);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'keyRefused' },
    });
    expect(await rowsOf(ps, id)).toEqual([
      { kind: 'title', value: answer.title, state: 'suggested' },
      { kind: 'description', value: answer.description, state: 'suggested' },
    ]);
  });

  it('is refused while the new run is waiting', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    await suggest(ps, id);

    await expect(suggest(ps, id)).rejects.toMatchObject({
      detail: 'AI is already working on this document.',
    });
    await ps.settle();
    expect(ps.jobRuns()).toHaveLength(2);
  });

  it('is refused to a Viewer, changing nothing', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });

    await expect(suggest(ps, id, viewer)).rejects.toMatchObject({ code: 'not_allowed' });
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(ps.jobRuns()).toHaveLength(1);
  });

  it('names who asked: by name to others, as “you” to them, and no one for an upload’s run', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await suggestedInvoice(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { startedHow: 'upload', askedBy: null },
    });
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });

    await suggest(ps, id, omar);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done', startedHow: 'asked', askedBy: { you: false, name: 'Omar Ali' } },
    });
    expect(await suggestionsOf(ps, id, omar)).toMatchObject({
      run: { askedBy: { you: true, name: 'Omar Ali' } },
    });
  });
});

describe('AI’s Suggest call on OCR’s words', slow, () => {
  const scannedWords = 'Northwind Supplies\nInvoice INV-2041\nTotal: 4,250.00';

  it('sends a photo’s OCR words, for a photo uploaded before AI was set up', async () => {
    await using ps = await startAi();
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    await ps.settle();
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: false });
    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();
    expect(fake.received).toEqual([]);

    expect(await suggest(ps, id)).toMatchObject({ run: { state: 'waiting', versionNumber: 1 } });
    await ps.settle();

    expect(sentText()).toContain(`File name: inv-2041.jpg\n\nFile text:\n${scannedWords}\n`);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done' },
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
  });

  it.each([
    ['read with no words', ' '],
    ['PaperStack couldn’t read', undefined],
  ])('sends the OCR words of a scanned PDF whose file text was %s', async (_, text) => {
    await using ps = await startQuiet();
    const id = await upload(ps, 'scan-2041.pdf');
    if (text === undefined) ps.failText(id);
    else ps.setText(id, text);
    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await suggest(ps, id);
    await ps.settle();

    expect(sentText()).toContain(`File name: scan-2041.pdf\n\nFile text:\n${scannedWords}\n`);
  });
});

describe('AI’s Suggest call refusing', slow, () => {
  /** Expects pressing Suggest on `id` refuses with `sentence` and changes nothing. */
  async function expectRefused(ps: TestEnvironment, id: string, sentence: string) {
    const before = await suggestionsOf(ps, id);
    const runs = ps.jobRuns().length;

    await expect(suggest(ps, id)).rejects.toMatchObject({
      code: 'plugin_call_failed',
      detail: sentence,
    });
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toEqual(before);
    expect(ps.jobRuns()).toHaveLength(runs);
  }

  it('refuses a document in the trash as unknown, changing nothing', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    await ps.person.documents.moveToTrash({ path: { id } });

    await expect(suggest(ps, id)).rejects.toMatchObject({ status: 404 });
    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
    expect(fake.received).toEqual([]);
  });

  it('refuses while AI isn’t set up, before anything else, sending nothing', async () => {
    await using ps = await startAi({ settings: { autoSuggest: false } });
    const id = await upload(ps, 'invoice-1042.pdf');

    await expectRefused(
      ps,
      id,
      'AI isn’t set up yet. An Owner or Admin can set it up in Settings → Plugins → AI.',
    );
    expect(fake.received).toEqual([]);
  });

  it('refuses while a run is waiting or running', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    await suggest(ps, id);

    await expect(suggest(ps, id)).rejects.toMatchObject({
      detail: 'AI is already working on this document.',
    });
    await ps.settle();
    expect(ps.jobRuns()).toHaveLength(1);
  });

  it('refuses before the current version’s words are read', async () => {
    await using ps = await startQuiet();
    const id = await upload(ps, 'invoice-1042.pdf');

    await expectRefused(
      ps,
      id,
      'PaperStack is still reading this file’s words. Try again in a moment.',
    );
  });

  it.each([
    ['only whitespace', ' \n\t '],
    ['words PaperStack couldn’t read', undefined],
  ])('refuses a file with %s', async (_, text) => {
    await using ps = await startQuiet();
    const id = await upload(ps, 'invoice-1042.pdf');
    if (text === undefined) ps.failText(id);
    else ps.setText(id, text);
    await ps.settle();

    await expectRefused(ps, id, 'This file has no words to work from.');
    expect(fake.received).toEqual([]);
  });

  it.each([
    ['no OCR plugin text yet', undefined],
    ['OCR plugin text of only whitespace', ' \n '],
  ])('refuses a photo with %s', async (_, ocrPluginText) => {
    await using ps = await startQuiet();
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    if (ocrPluginText !== undefined) ps.setPluginText(id, 'ocr', ocrPluginText);
    await ps.settle();

    await expectRefused(ps, id, 'This file has no words to work from.');
    expect(fake.received).toEqual([]);
  });

  it('refuses a scanned PDF neither of whose texts has words', async () => {
    await using ps = await startQuiet();
    const id = await upload(ps, 'scan-2041.pdf');
    ps.failText(id);
    ps.setPluginText(id, 'ocr', '  ');
    await ps.settle();

    await expectRefused(ps, id, 'This file has no words to work from.');
    expect(fake.received).toEqual([]);
  });

  it('refuses a Viewer, changing nothing', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });

    await expect(suggest(ps, id, viewer)).rejects.toMatchObject({ code: 'not_allowed' });
    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null });
  });

  it('answers a document the person can’t see as unknown, changing nothing', async () => {
    await using ps = await startQuiet();
    const id = await readInvoice(ps);
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });
    const omar = await ps.addPerson({ name: 'Omar Ali', role: 'member' });

    await expect(suggest(ps, id, omar)).rejects.toMatchObject({
      status: 404,
      code: 'document_not_found',
    });
    await ps.settle();

    expect(ps.jobRuns()).toEqual([]);
    expect(await ps.db.select().from(aiRuns)).toEqual([]);
  });
});
