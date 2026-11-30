// AI's "Suggest with AI" list action, on the SDK's test environment against the fake AI server:
// Sara selects documents in the documents list and AI runs on each one as "Suggest with AI" does
// on one, following every feature's setting like an upload. Each item checks, as it starts, the
// trash, a run already working, the settings and the document's words, failing at once with its
// plain message and no request where asking can't help.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggest,
  suggestionsOf,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { aiRuns } from './data/ai-runs.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The list action's key, as the manifest lists it. */
const action = 'suggest-with-ai';

/** AI on the fake with "Use AI on new uploads" off, `settings` on top, so nothing starts by itself. */
const startQuiet = (settings: Record<string, string | boolean> = {}) =>
  startAi({ settings: { ...fakeSettings(fake.address), autoSuggest: false, ...settings } });

/** Uploads a PDF named `name` with `text` as its words, read; answers its document id. */
async function readDocument(ps: TestEnvironment, name: string, text: string): Promise<string> {
  const id = await upload(ps, name);
  ps.setText(id, text);
  await ps.settle();
  return id;
}

/** Three older invoices, read, with no AI run yet; answers their ids. */
const invoices = async (ps: TestEnvironment) => [
  await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042\nAcme Corporation'),
  await readDocument(ps, 'invoice-1043.pdf', 'INVOICE 1043\nAcme Corporation'),
  await readDocument(ps, 'invoice-1044.pdf', 'INVOICE 1044\nAcme Corporation'),
];

/** Sara, an Admin, who runs the list action in these tests. */
const sara = (ps: TestEnvironment) => ps.addPerson({ name: 'Sara Stone', role: 'admin' });

/** The list action's job runs. */
const listRuns = (ps: TestEnvironment) =>
  ps.jobRuns().filter((each) => each.job === 'suggest-listed');

describe('AI’s Suggest with AI list action', slow, () => {
  it('runs on each selected document, asked by the person who started it, one request each', async () => {
    await using ps = await startQuiet();
    const ids = await invoices(ps);
    const by = await sara(ps);

    const run = await ps.plugin.startListAction(action, { documentIds: ids, by });
    await ps.settle();

    expect(fake.received).toHaveLength(3);
    expect(listRuns(ps)).toMatchObject([
      { id: run.id, input: {}, items: ids, status: 'finished', doneCount: 3, failedItems: [] },
    ]);
    // No second job: the items did the runs' work themselves.
    expect(ps.jobRuns().filter((each) => each.job === 'suggest')).toEqual([]);
    for (const id of ids) {
      expect(await suggestionsOf(ps, id)).toMatchObject({
        run: { state: 'done', startedHow: 'asked', askedBy: { name: 'Sara Stone' } },
        suggestions: [{ value: invoiceAnswer.title }, { value: invoiceAnswer.description }],
      });
    }
  });

  it('leaves a document AI is already working on quietly, with no second request', async () => {
    await using ps = await startQuiet();
    const [first, working] = await invoices(ps);
    if (first === undefined || working === undefined) throw new Error('No invoices.');
    await suggest(ps, working);
    await ps.settle();
    await ps.db.update(aiRuns).set({ state: 'running' }).where(eq(aiRuns.documentId, working));
    const sentBefore = fake.received.length;

    await ps.plugin.startListAction(action, { documentIds: [first, working] });
    await ps.settle();

    expect(fake.received).toHaveLength(sentBefore + 1);
    expect(listRuns(ps)).toMatchObject([{ doneCount: 2, failedItems: [] }]);
    expect(await suggestionsOf(ps, working)).toMatchObject({ run: { state: 'running' } });
  });

  it('tries an item again after a busy provider, still as its own run, and makes it in the end', async () => {
    fake.answerInTurn({ serverError: 503 }, { answer: invoiceAnswer });
    await using ps = await startQuiet();
    const id = await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042');

    await ps.plugin.startListAction(action, { documentIds: [id] });
    await ps.settle();

    expect(fake.received).toHaveLength(2);
    expect(listRuns(ps)).toMatchObject([{ doneCount: 1, failedItems: [] }]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'done' } });
  });

  it('fails a document with no words at once, saving nothing on it', async () => {
    await using ps = await startQuiet();
    const blank = await readDocument(ps, 'blank.pdf', '   ');

    await ps.plugin.startListAction(action, { documentIds: [blank] });
    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(listRuns(ps)).toMatchObject([
      { failedItems: [{ item: blank, error: 'This file has no words to work from.' }] },
    ]);
    expect(await suggestionsOf(ps, blank)).toMatchObject({ run: null, suggestions: [] });
  });

  it('sends nothing for a document moved to the trash after the start', async () => {
    await using ps = await startQuiet();
    const id = await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042');
    await ps.plugin.startListAction(action, { documentIds: [id] });
    await ps.person.documents.moveToTrash({ path: { id } });

    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(listRuns(ps)).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('ends the run of a document moved to the trash skipped, as asked by the person', async () => {
    await using ps = await startQuiet();
    const id = await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042');
    await suggest(ps, id);
    await ps.settle();
    const sentBefore = fake.received.length;
    const by = await sara(ps);
    await ps.plugin.startListAction(action, { documentIds: [id], by });
    await ps.person.documents.moveToTrash({ path: { id } });

    await ps.settle();

    expect(fake.received).toHaveLength(sentBefore);
    expect(listRuns(ps)).toMatchObject([{ status: 'finished', failedItems: [] }]);
    expect(await ps.db.select().from(aiRuns).where(eq(aiRuns.documentId, id))).toMatchObject([
      { state: 'skipped', startedHow: 'asked', startedByName: 'Sara Stone' },
    ]);
  });

  it('fails every item at once with all four features Off, sending nothing', async () => {
    const off = { title: 'off', description: 'off', tags: 'off', fields: 'off' };
    await using ps = await startQuiet(off);
    const ids = await invoices(ps);

    await ps.plugin.startListAction(action, { documentIds: ids });
    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(listRuns(ps)[0]?.failedItems).toEqual(
      ids.map((item) => ({
        item,
        error:
          'All AI features are off. An Owner or Admin can turn them on in Settings → Plugins → AI.',
      })),
    );
  });

  it('fails an item at once while AI isn’t set up, sending nothing', async () => {
    await using ps = await startAi({ settings: { autoSuggest: false } });
    const id = await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042');

    await ps.plugin.startListAction(action, { documentIds: [id] });
    await ps.settle();

    expect(listRuns(ps)).toMatchObject([
      {
        failedItems: [
          {
            item: id,
            error:
              'AI isn’t set up yet. An Owner or Admin can set it up in Settings → Plugins → AI.',
          },
        ],
      },
    ]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ setUp: false, run: null });
  });

  it.each([
    [
      'keyRefused',
      'Your API key was refused. An Owner or Admin can check it in Settings → Plugins → AI.',
    ],
    [
      'outOfCredit',
      'Your AI account is out of credit or reached its spending limit. Top it up with your provider, then try again.',
    ],
  ] as const)(
    'fails an item at once after a %s problem the settings haven’t changed since, and asks again once they have',
    async (problem, message) => {
      fake.answerInTurn(problem, { answer: invoiceAnswer });
      await using ps = await startQuiet();
      const [first, second] = await invoices(ps);
      if (first === undefined || second === undefined) throw new Error('No invoices.');
      await suggest(ps, first);
      await ps.settle();
      expect(fake.received).toHaveLength(1);

      await ps.plugin.startListAction(action, { documentIds: [second] });
      await ps.settle();

      expect(fake.received).toHaveLength(1);
      expect(listRuns(ps)).toMatchObject([{ failedItems: [{ item: second, error: message }] }]);
      expect(await suggestionsOf(ps, second)).toMatchObject({
        run: { state: 'failed', reason: problem, askedBy: { you: true } },
      });

      await ps.plugin.saveSettings({ apiKey: 'sk-test-another-key' });
      await ps.plugin.startListAction(action, { documentIds: [second] });
      await ps.settle();

      expect(fake.received).toHaveLength(2);
      expect(await suggestionsOf(ps, second)).toMatchObject({ run: { state: 'done' } });
    },
  );

  it('fills in what is set to Fill in automatically and suggests the rest, as on upload', async () => {
    await using ps = await startQuiet({ title: 'fill', description: 'suggest' });
    const id = await readDocument(ps, 'invoice-1042.pdf', 'INVOICE 1042');

    await ps.plugin.startListAction(action, { documentIds: [id] });
    await ps.settle();

    const document = await ps.person.documents.get({ path: { id } });
    expect(document.title).toBe(invoiceAnswer.title);
    expect(document.description).not.toBe(invoiceAnswer.description);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      filled: [{ kind: 'title', value: invoiceAnswer.title }],
      suggestions: [{ kind: 'description', value: invoiceAnswer.description, state: 'suggested' }],
    });
    const { items } = await ps.person.auditLog.list({ query: { activity: ['document.edited'] } });
    expect(items.map(({ doer }) => doer.kind)).toEqual(['plugin']);
  });

  it('is refused to a Viewer and on a document hidden from plugins, changing nothing', async () => {
    await using ps = await startQuiet();
    const viewer = await ps.addPerson({ name: 'Vera Vance', role: 'viewer' });
    const [id, hidden] = await invoices(ps);
    if (id === undefined || hidden === undefined) throw new Error('No invoices.');
    await ps.person.access.setDocumentLimited({ path: { id: hidden }, body: { limited: true } });
    const before = ps.jobRuns().length;

    await expect(
      ps.plugin.startListAction(action, { documentIds: [id], by: viewer }),
    ).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
    await expect(
      ps.plugin.startListAction(action, { documentIds: [id, hidden] }),
    ).rejects.toMatchObject({ status: 404, code: 'document_not_found' });
    await ps.settle();

    expect(ps.jobRuns()).toHaveLength(before);
    expect(fake.received).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: null });
  });
});
