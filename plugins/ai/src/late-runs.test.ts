// A late AI run (ADR 0124), on the SDK's test environment against the fake AI server: a run for a
// version that is no longer the document's current one sends nothing when a newer version came
// before it sent, saves nothing when one came while the provider was answering, and either way
// ends quietly, leaving the run row to the current version's run.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeSettings,
  invoiceAnswer,
  newVersion,
  slow,
  startAi,
  suggest,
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
 * Uploads an invoice, has its words read and presses "Suggest" on it, leaving its run for version 1
 * waiting for its job; answers its document id.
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

/** The corrected invoice's words, version 2's. */
const correctedText = 'INVOICE 1042 (corrected)\nAcme Corporation\nTotal due: 1,250.00 EUR';

/**
 * Turns "Suggest for new uploads" on and has the words of document `id`'s version 2 read, so it
 * gets a run of its own as the late one ends.
 */
async function version2Read(ps: TestEnvironment, id: string) {
  await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: true });
  ps.setText(id, correctedText);
}

/** The text of every request the fake got: the user message, after the instructions. */
const sentTexts = () =>
  fake.received.map(({ body }) => {
    const { messages } = JSON.parse(body) as { messages: { content: string }[] };
    return messages[1]?.content ?? '';
  });

/** Expects the run row and the suggestions of document `id` to be version 2's own. */
async function expectVersion2s(ps: TestEnvironment, id: string) {
  expect(await runOf(ps, id)).toMatchObject({ state: 'done', versionNumber: 2 });
  expect(await suggestionsOf(ps, id)).toMatchObject({
    versionNumber: 2,
    suggestions: [{ versionNumber: 2 }, { versionNumber: 2 }],
  });
  expect(await ps.db.select().from(aiSuggestions)).toHaveLength(2);
}

describe('a run whose version is no longer current before it sends', slow, () => {
  it('never sends that version’s text to the provider, saves nothing and ends done', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');

    await ps.settle();

    expect(fake.received).toEqual([]);
    expect(await ps.db.select().from(aiSuggestions)).toEqual([]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('leaves the row to the current version’s own run, which sends only its text', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    await version2Read(ps, id);

    await ps.settle();

    expect(sentTexts()).toEqual([expect.stringContaining('(corrected)')]);
    await expectVersion2s(ps, id);
  });

  it('ends its own run done when no run for the current version took its place', async () => {
    await using ps = await startQuiet();
    const id = await waitingRun(ps);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');

    await ps.settle();

    expect(await runOf(ps, id)).toMatchObject({ state: 'done', versionNumber: 1, reason: null });
    expect(await suggestionsOf(ps, id)).toMatchObject({ run: { state: 'done' }, suggestions: [] });
  });
});

describe('a run whose answer arrives after a newer version became current', slow, () => {
  /**
   * Presses "Suggest" on version 1 and, while the fake holds its answer, adds version 2 (and does
   * `meanwhile`), then lets the answer come; answers the document's id once all has settled.
   */
  async function lateAnswer(
    ps: TestEnvironment,
    meanwhile: (id: string) => Promise<unknown> = async () => undefined,
  ): Promise<string> {
    let release = () => {};
    const heldUntil = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.answerWith({ answer: invoiceAnswer, heldUntil });
    const id = await waitingRun(ps);
    const settled = ps.settle();
    await fake.untilReceived(1);
    await newVersion(ps, id, 'invoice-1042-v2.pdf');
    await meanwhile(id);
    release();
    await settled;
    return id;
  }

  it('saves nothing, so the section doesn’t show it, and the job is done', async () => {
    await using ps = await startQuiet();
    const id = await lateAnswer(ps);

    expect(fake.received).toHaveLength(1);
    expect(await ps.db.select().from(aiSuggestions)).toEqual([]);
    expect(await suggestionsOf(ps, id)).toMatchObject({ versionNumber: 2, suggestions: [] });
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', failedItems: [] }]);
  });

  it('leaves the row to the current version’s own run, whose answer is kept', async () => {
    await using ps = await startQuiet();
    const id = await lateAnswer(ps, (documentId) => version2Read(ps, documentId));

    expect(fake.received).toHaveLength(2);
    await expectVersion2s(ps, id);
  });
});
