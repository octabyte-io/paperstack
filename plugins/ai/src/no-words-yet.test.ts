// AI's "AI suggestions" section waiting on OCR, on the SDK's test environment against the fake AI
// server: the `suggestions` call says "no words yet" while the current version has no run, OCR's
// text has no real words and the file text was read empty, failed, or is never read (a picture),
// worked out live each time; never while PaperStack is still reading a file it reads, nor once
// there are real words or a run of the current version.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggestedUpload,
  suggestionsOf,
  upload,
  uploadPicture,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

const scannedWords = 'Northwind Supplies\nInvoice INV-2041\nTotal: 4,250.00';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** AI set up for the fake, with `settings` on top. */
const started = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), ...settings } });

/** Whether the section of document `id` says "no words yet", as `as` is answered. */
const noWordsYet = async (ps: TestEnvironment, id: string, as?: TestEnvironment['person']) =>
  ((await suggestionsOf(ps, id, as)) as { noWordsYet: boolean }).noWordsYet;

describe('AI’s section waiting on OCR', slow, () => {
  it('says no words yet for a photo OCR hasn’t read, the same to a Viewer', async () => {
    await using ps = await started();
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    await ps.settle();

    expect(await noWordsYet(ps, id)).toBe(true);
    expect(await noWordsYet(ps, id, viewer)).toBe(true);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null, suggestions: [] });
  });

  it('still says no words yet once OCR hands in only whitespace', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    ps.setPluginText(id, 'ocr', ' \n ');
    await ps.settle();

    expect(await noWordsYet(ps, id)).toBe(true);
  });

  it.each([
    ['read with no words', ' '],
    ['PaperStack couldn’t read', undefined],
  ])('says no words yet for a scanned PDF whose file text was %s', async (_, text) => {
    await using ps = await started();
    const id = await upload(ps, 'scan-2041.pdf');
    if (text === undefined) ps.failText(id);
    else ps.setText(id, text);
    await ps.settle();

    expect(await noWordsYet(ps, id)).toBe(true);
  });

  it('doesn’t while PaperStack is still reading a PDF', async () => {
    await using ps = await started();
    const id = await upload(ps, 'invoice-1042.pdf');

    expect(await noWordsYet(ps, id)).toBe(false);
  });

  it('stops once OCR’s words come and the run goes, then shows the suggestions', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    await ps.settle();
    expect(await noWordsYet(ps, id)).toBe(true);

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({
      noWordsYet: false,
      run: { state: 'done', versionNumber: 1 },
      suggestions: [{ value: invoiceAnswer.title }, { value: invoiceAnswer.description }],
    });
  });

  it('doesn’t once there are real words but no run, as for an older document', async () => {
    await using ps = await started({ autoSuggest: false });
    const id = await uploadPicture(ps, 'inv-2041.jpg');
    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({ noWordsYet: false, run: null });
  });

  it('says no words yet for a new version with none, keeping the older suggestions', async () => {
    await using ps = await started();
    const id = await suggestedUpload(ps);
    await newVersion(ps, id, 'scan-2041.pdf');
    ps.failText(id);
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({
      noWordsYet: true,
      versionNumber: 2,
      run: { versionNumber: 1 },
      suggestions: [{ value: invoiceAnswer.title }, { value: invoiceAnswer.description }],
    });
  });
});
