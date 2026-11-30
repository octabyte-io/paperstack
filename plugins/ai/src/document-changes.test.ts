// What AI does as a document and the plugin change (ADR 0123, "What happens when things change"),
// on the SDK's test environment against the fake AI server: a run whose document went to the trash
// before its job ran is skipped and sends nothing, and "Suggest again" is offered once it is back;
// one whose document was hidden from plugins fails at once and sends nothing; a document deleted
// for good takes its rows with it; and turning AI off ends a waiting run as stopped, with no
// catch-up once it is back on. A new version gets a run of its own: see `new-versions.test.ts`.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggest,
  suggestedUpload,
  suggestionsOf,
  upload,
} from '../testing/ai.js';
import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';
import { aiRuns } from './data/ai-runs.js';
import { aiSuggestions } from './data/ai-suggestions.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: invoiceAnswer });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** AI on the fake with "Suggest for new uploads" off, so only "Suggest" starts a run. */
const startQuiet = () =>
  startAi({ settings: { ...fakeSettings(fake.address), autoSuggest: false } });

/**
 * Uploads an invoice, has its words read and presses "Suggest" on it, leaving its run waiting for
 * its job; answers its document id.
 */
async function waitingRun(ps: TestEnvironment): Promise<string> {
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR');
  await ps.settle();
  await suggest(ps, id);
  return id;
}

/** The run row of document `id`. */
async function runOf(ps: TestEnvironment, id: string) {
  const [run] = await ps.db.select().from(aiRuns).where(eq(aiRuns.documentId, id));
  return run;
}

describe('a document in the trash when its run’s job runs', slow, () => {
  it('skips the run and sends nothing; once restored, Suggest again is offered and works', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await ps.person.documents.moveToTrash({ path: { id } });

    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(await runOf(ps, id)).toMatchObject({ state: 'skipped', reason: null });
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);

    await ps.person.trash.restoreDocument({ path: { id } });
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'skipped' },
      suggestions: [],
    });
    await suggest(ps, id);
    await ps.settle();
    expect(fake.received).toHaveLength(1);
    expect(await runOf(ps, id)).toMatchObject({ state: 'done' });
  });
});

describe('a document hidden from plugins when its run’s job runs', slow, () => {
  it('fails the run at once and sends nothing', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await ps.person.access.setDocumentLimited({ path: { id }, body: { limited: true } });

    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(await runOf(ps, id)).toMatchObject({ state: 'failed', reason: 'hidden', tries: 0 });
    // Failed at once by its first try, never tried again.
    expect(ps.jobRuns()).toMatchObject([
      {
        status: 'finished_with_failures',
        failedItems: [{ error: 'The document was hidden from plugins' }],
      },
    ]);
  });
});

describe('a document deleted for good', slow, () => {
  it('takes its AI run and suggestions with it, leaving other documents’ rows', async () => {
    await using ps = await startAi({ settings: fakeSettings(fake.address) });
    const kept = await suggestedUpload(ps);
    const id = await suggestedUpload(ps);
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id } });

    await ps.settle();

    expect(ps.failedEvents).toEqual([]);
    expect((await ps.db.select().from(aiRuns)).map((run) => run.documentId)).toEqual([kept]);
    const suggestions = await ps.db.select().from(aiSuggestions);
    expect(suggestions.map((row) => row.documentId)).toEqual([kept, kept]);
  });

  it('ends its run’s job quietly when the document went before the job ran', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await ps.person.documents.moveToTrash({ path: { id } });
    await ps.person.trash.deleteDocumentForGood({ path: { id } });

    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(await ps.db.select().from(aiRuns)).toEqual([]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });
});

describe('turning AI off', slow, () => {
  it('ends a waiting run as stopped once AI is on again, starting no catch-up', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await ps.plugin.disable();
    await ps.settle();
    // A new upload's words read while AI is off are never caught up, even for new uploads.
    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: true });
    const other = await upload(ps, 'receipt.pdf');
    ps.setText(other, 'RECEIPT 77');

    await ps.plugin.enable();
    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({
      run: { state: 'failed', reason: 'turnedOff' },
      suggestions: [],
    });
    expect(ps.jobRuns()).toMatchObject([{ status: 'stopped' }]);
    expect(await runOf(ps, other)).toBeUndefined();
  });
});
