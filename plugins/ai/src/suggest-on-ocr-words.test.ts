// AI starting on the first real words a version has (ADR 0122), on the SDK's test environment
// against the fake AI server: a text PDF on its file text once PaperStack read it
// (`version.text_read`), a photo or a scanned PDF on the words OCR hands in (`version.text_saved`
// from OCR), whichever real words come first, never waiting for OCR, and never on another plugin's
// text or a version no longer current. One run per version, however many signals come.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggestionsOf,
  upload,
  uploadPicture,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

/** The words OCR reads in the INV-2041 invoice photo. */
const scannedWords = 'Northwind Supplies\nInvoice INV-2041\nTotal: 4,250.00';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The text of the `index`th request the fake got: the user message, after the instructions. */
const sentText = (index = 0) => {
  const { messages } = JSON.parse(fake.received[index]?.body ?? '{}') as {
    messages: { content: string }[];
  };
  return messages[1]?.content ?? '';
};

/** AI set up for the fake, with `settings` on top. */
const started = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), ...settings } });

/** Expects AI sent nothing and started no run on document `id`. */
async function expectNothing(ps: TestEnvironment, id: string) {
  expect(fake.received).toEqual([]);
  expect(ps.jobRuns()).toEqual([]);
  expect(await suggestionsOf(ps, id)).toMatchObject({ run: null, suggestions: [] });
}

/** Expects AI made suggestions for document `id` with one run, sending once. */
async function expectSuggested(ps: TestEnvironment, id: string) {
  expect(fake.received).toHaveLength(1);
  expect(ps.jobRuns()).toMatchObject([{ job: 'suggest', status: 'finished' }]);
  expect(await suggestionsOf(ps, id)).toMatchObject({
    run: { state: 'done', versionNumber: 1 },
    suggestions: [{ value: invoiceAnswer.title }, { value: invoiceAnswer.description }],
  });
}

describe('AI on a photo or a scan', slow, () => {
  it('starts a text PDF on its file text, with no OCR plugin text', async () => {
    await using ps = await started();
    const id = await upload(ps, 'invoice-1042.pdf');

    ps.setText(id, 'INVOICE 1042');
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain('INVOICE 1042');
  });

  it('starts a photo on the first words OCR hands in', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'invoice-scan.jpg');
    await ps.settle();
    await expectNothing(ps, id);

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain('invoice-scan.jpg');
    expect(sentText()).toContain(scannedWords);
  });

  it('waits on a scanned PDF’s empty file text, then starts on OCR’s words', async () => {
    await using ps = await started();
    const id = await upload(ps, 'copier-scan.pdf');

    ps.setText(id, ' \n ');
    await ps.settle();
    await expectNothing(ps, id);

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain(scannedWords);
  });

  it('waits on a file text PaperStack couldn’t read, then starts on OCR’s words', async () => {
    await using ps = await started();
    const id = await upload(ps, 'broken-scan.pdf');

    ps.failText(id);
    await ps.settle();
    await expectNothing(ps, id);

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain(scannedWords);
  });

  it('starts a mixed PDF on its file text when that comes first, OCR’s later words starting nothing more', async () => {
    await using ps = await started();
    const id = await upload(ps, 'mixed.pdf');

    ps.setText(id, 'Cover letter');
    await ps.settle();
    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain('Cover letter');
    expect(sentText()).not.toContain('INV-2041');
  });

  it('starts nothing on OCR’s words while a PDF’s file text isn’t read yet, then sends both', async () => {
    await using ps = await started();
    const id = await upload(ps, 'mixed.pdf');

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();
    await expectNothing(ps, id);

    ps.setText(id, 'Cover letter');
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain(`Cover letter\n\n${scannedWords}`);
  });

  it('starts an empty-text PDF on OCR’s words that came before its file text was read', async () => {
    await using ps = await started();
    const id = await upload(ps, 'copier-scan.pdf');

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();
    ps.setText(id, '');
    await ps.settle();

    await expectSuggested(ps, id);
    expect(sentText()).toContain(scannedWords);
  });

  it('starts nothing on OCR’s plugin text that is only whitespace', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'blank.jpg');

    ps.setPluginText(id, 'ocr', ' \n ');
    await ps.settle();

    await expectNothing(ps, id);
  });

  it('starts nothing on another plugin’s text, and never sends it', async () => {
    await using ps = await started();
    const picture = await uploadPicture(ps, 'invoice-scan.jpg');
    const pdf = await upload(ps, 'invoice-1042.pdf');

    ps.setPluginText(picture, 'word-count', 'Words: 6');
    ps.setPluginText(pdf, 'word-count', 'Secret translation');
    await ps.settle();
    await expectNothing(ps, picture);
    ps.setText(pdf, 'INVOICE 1042');
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(sentText()).toContain('INVOICE 1042');
    expect(sentText()).not.toContain('Secret translation');
    expect(await suggestionsOf(ps, picture)).toMatchObject({ run: null });
  });

  it('ignores OCR’s words for a version no longer current', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'invoice-scan.jpg');
    await newVersion(ps, id, 'invoice-scan-v2.pdf');

    ps.setPluginText(id, 'ocr', scannedWords, { version: 1 });
    await ps.settle();

    await expectNothing(ps, id);
  });

  it('runs once however many words OCR hands in', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'invoice-scan.jpg');

    ps.setPluginText(id, 'ocr', 'Northwind Supplies');
    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();
    ps.setPluginText(id, 'ocr', `${scannedWords}\nPage 2`);
    await ps.settle();

    await expectSuggested(ps, id);
  });

  it('starts nothing on OCR’s words with Suggest for new uploads off', async () => {
    await using ps = await started({ autoSuggest: false });
    const id = await uploadPicture(ps, 'invoice-scan.jpg');

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectNothing(ps, id);
  });

  it('starts nothing on OCR’s words while AI isn’t set up', async () => {
    await using ps = await startAi();
    const id = await uploadPicture(ps, 'invoice-scan.jpg');

    ps.setPluginText(id, 'ocr', scannedWords);
    await ps.settle();

    await expectNothing(ps, id);
  });
});
