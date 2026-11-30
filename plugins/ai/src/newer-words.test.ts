// Newer words for a version whose run already read its words (ADR 0124), on the SDK's test
// environment against the fake AI server: OCR's plugin text handed in later ("Read again", "Run
// OCR", later pages of a long scan) never runs AI again by itself; the `suggestions` call marks
// the current version's run as having newer words, and "Suggest again" runs once on all the words
// there now, replacing only the waiting suggestions and clearing the mark. A hand-in before the
// run read the words marks nothing, as the run reads the latest ones.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  decide,
  fakeSettings,
  invoiceAnswer,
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

const page1 = 'Northwind Supplies\nInvoice INV-2041\nPage 1 of 2';
const page2 = 'Total: 4,250.00\nPage 2 of 2';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The user message of the `index`th request the fake got. */
const sentText = (index: number) =>
  (JSON.parse(fake.received[index]?.body ?? '{}') as { messages: { content: string }[] })
    .messages[1]?.content ?? '';

/** AI set up for the fake, with `settings` on top. */
const started = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), ...settings } });

/** Uploads a photo whose page 1 OCR reads, and lets AI suggest from it; answers its document id. */
async function suggestedFromPage1(ps: TestEnvironment): Promise<string> {
  const id = await uploadPicture(ps, 'scan-2041.jpg');
  ps.setPluginText(id, 'ocr', page1);
  await ps.settle();
  expect(fake.received).toHaveLength(1);
  return id;
}

describe('newer words after a run read the words', slow, () => {
  it('marks the run when OCR hands in more words later, running nothing by itself', async () => {
    await using ps = await started();
    const id = await suggestedFromPage1(ps);
    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: false });

    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(ps.jobRuns()).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      newerWords: true,
      run: { state: 'done', versionNumber: 1 },
      suggestions: [{ value: invoiceAnswer.title }, { value: invoiceAnswer.description }],
    });
  });

  it('marks the run of a text PDF whose OCR words come after its file text was sent', async () => {
    await using ps = await started();
    const id = await upload(ps, 'mixed.pdf');
    ps.setText(id, 'Cover letter');
    await ps.settle();

    ps.setPluginText(id, 'ocr', page1);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: true });
  });

  it('marks the run with "Suggest for new uploads" off, after a Suggest', async () => {
    await using ps = await started({ autoSuggest: false });
    const id = await uploadPicture(ps, 'scan-2041.jpg');
    ps.setPluginText(id, 'ocr', page1);
    await ps.settle();
    await suggest(ps, id);
    await ps.settle();

    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: true });
  });

  it('marks nothing for words handed in before the run read them: it reads the latest', async () => {
    await using ps = await started();
    const id = await uploadPicture(ps, 'scan-2041.jpg');

    ps.setPluginText(id, 'ocr', page1);
    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(sentText(0)).toContain(page2);
    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: false });
  });

  it('marks nothing for another plugin’s text', async () => {
    await using ps = await started();
    const id = await suggestedFromPage1(ps);

    ps.setPluginText(id, 'word-count', 'Words: 9');
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: false });
  });

  it('marks nothing for words of a version no longer current', async () => {
    await using ps = await started({ autoSuggest: false });
    const id = await uploadPicture(ps, 'scan-2041.jpg');
    ps.setPluginText(id, 'ocr', page1);
    await ps.settle();
    await suggest(ps, id);
    await ps.settle();
    await newVersion(ps, id, 'scan-2041-v2.pdf');

    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`, { version: 1 });
    await ps.settle();

    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: false });
  });
});

describe('“Suggest again” on newer words', slow, () => {
  it('sends all the words there now, replaces only waiting suggestions, and clears the mark', async () => {
    await using ps = await started();
    const id = await suggestedFromPage1(ps);
    const { title } = await suggestionsByKind(ps, id);
    await decide(ps, id, { reject: [title.id] });
    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`);
    await ps.settle();
    const newer = {
      title: invoiceAnswer.title,
      description: 'Northwind Supplies invoice INV-2041 for 4,250.00.',
      tags: [],
    };
    fake.answerWith({ answer: newer });

    expect(await suggest(ps, id)).toMatchObject({
      newerWords: false,
      run: { state: 'waiting' },
    });
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(sentText(1)).toContain(`${page1}\n\n${page2}`);
    expect(ps.jobRuns()).toHaveLength(2);
    const answered = await suggestionsOf(ps, id);
    expect(answered).toMatchObject({ newerWords: false, run: { state: 'done' } });
    expect(
      (answered as { suggestions: { kind: string; value: string; state: string }[] }).suggestions,
    ).toMatchObject([
      { kind: 'title', value: invoiceAnswer.title, state: 'rejected' },
      { kind: 'description', value: newer.description, state: 'suggested' },
    ]);
  });

  it('refuses a Viewer, changing nothing', async () => {
    await using ps = await started();
    const id = await suggestedFromPage1(ps);
    ps.setPluginText(id, 'ocr', `${page1}\n\n${page2}`);
    await ps.settle();
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });

    await expect(suggest(ps, id, viewer)).rejects.toMatchObject({ code: 'not_allowed' });
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(await suggestionsOf(ps, id)).toMatchObject({ newerWords: true });
  });
});
