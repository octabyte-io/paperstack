// AI suggesting a title and a description for a new upload, on the SDK's test environment against
// the fake AI server: once PaperStack has read a new document's words (`version.text_read`), one
// AI run sends its file name and text to the AI provider and keeps the answer as two AI
// suggestions, which the `suggestions` call answers. Anything else starts nothing and sends nothing
// (a file with no words to work from: see `failed-runs.test.ts`; OCR's words: see
// `suggest-on-ocr-words.test.ts`).
import type { PaperStackEvent } from '@octabyte-io/paperstack-plugin-sdk';
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fakeSettings, newVersion, slow, startAi, suggestionsOf, upload } from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

const invoiceText = 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR';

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

/** The messages of the `index`th request the fake got. */
const messagesOf = (index = 0) =>
  (JSON.parse(fake.received[index]?.body ?? '{}') as { messages: { content: string }[] }).messages;

describe('AI on a new upload', slow, () => {
  it('sends the file name and text once its words are read, and keeps the answer as suggestions', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await upload(ps, 'invoice-1042.pdf');

    ps.setText(id, invoiceText);
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    const [, user] = messagesOf();
    expect(user?.content).toContain('invoice-1042.pdf');
    expect(user?.content).toContain(invoiceText);
    expect(ps.jobRuns()).toMatchObject([
      { job: 'suggest', status: 'finished', input: { documentId: id, startedHow: 'upload' } },
    ]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'done', versionNumber: 1 },
      now: { title: 'invoice-1042', description: '', tagIds: [] },
      suggestions: [
        { kind: 'title', value: answer.title, state: 'suggested' },
        { kind: 'description', value: answer.description, state: 'suggested' },
      ],
    });
  });

  it('answers the suggestions to a Viewer too', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await upload(ps, 'invoice-1042.pdf');
    ps.setText(id, invoiceText);
    await ps.settle();
    const viewer = await ps.addPerson({ name: 'Vera Lind', role: 'viewer' });

    expect(await suggestionsOf(ps, id, viewer)).toMatchObject({
      setUp: true,
      provider: 'Other OpenAI-compatible server',
      suggestions: [{ value: answer.title }, { value: answer.description }],
    });
  });

  /** Expects AI started no run on document `id` and sent nothing. */
  async function expectNothing(ps: TestEnvironment, id: string) {
    expect(fake.received).toEqual([]);
    expect(ps.jobRuns()).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null, suggestions: [] });
  }

  it('starts on a second version’s words alone when they come before the first’s', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await upload(ps, 'invoice-1042.pdf');
    await newVersion(ps, id, 'invoice-1042-v2.pdf');

    ps.setText(id, invoiceText);
    ps.setText(id, 'INVOICE 1042, the first file', { version: 1 });
    await ps.settle();

    expect(fake.received).toHaveLength(1);
    expect(messagesOf()[1]?.content).toContain(invoiceText);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { versionNumber: 2 } });
  });

  it('starts nothing with Suggest for new uploads off', async () => {
    await using ps = await startAi({
      settings: { ...fakeSettings(fake.address), autoSuggest: false },
    });
    const id = await upload(ps, 'invoice-1042.pdf');

    ps.setText(id, invoiceText);
    await ps.settle();

    await expectNothing(ps, id);
  });

  it('starts nothing while AI isn’t set up', async () => {
    await using ps = await startAi();
    const id = await upload(ps, 'invoice-1042.pdf');

    ps.setText(id, invoiceText);
    await ps.settle();

    await expectNothing(ps, id);
  });

  it('starts nothing for a document that already has an AI run', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const id = await upload(ps, 'invoice-1042.pdf');
    ps.setText(id, invoiceText);
    await ps.settle();
    const [run] = ps.jobRuns();
    const { versionId } = run?.input as { versionId: string };

    await ps.sendEvent(textReadEvent(id, versionId));

    expect(fake.received).toHaveLength(1);
    expect(ps.jobRuns()).toHaveLength(1);
  });
});

/** `version.text_read` for version `versionId` of document `id`, read, sent again by System. */
function textReadEvent(id: string, versionId: string): PaperStackEvent<'version.text_read', 1> {
  return {
    id: crypto.randomUUID(),
    name: 'version.text_read',
    version: 1,
    happenedAt: new Date().toISOString(),
    organizationId: crypto.randomUUID(),
    doer: { kind: 'system', userId: null, pluginName: null },
    subject: { kind: 'document', id },
    auditEntryId: null,
    data: { versionId, state: 'read' },
  };
}
