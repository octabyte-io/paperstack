// The organization's last settings problem, on the SDK's test environment against the fake AI
// server, read through the Connection box's `connection` call: only a "fix the settings" failure
// of a run sets it (not one with a single document, nor a busy provider), and there is no global
// stop, so the next document still asks. Saving changed connection settings hides it, saving
// other settings doesn't, and a later request the provider answers (a run or Test connection)
// clears it. How the box draws it is in `last-problem.test.tsx`.
import type { TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  connectionOf,
  fakeSettings,
  invoiceAnswer,
  slow,
  startAi,
  suggestedUpload,
  suggestionsByKind,
  testConnectionOf,
} from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';

let fake: FakeAiServer;
let ps: TestEnvironment;

beforeEach(async () => {
  fake = await startFakeAiServer();
  ps = await startAi({ settings: fakeSettings(fake.address) });
});

afterEach(async () => {
  await ps.close();
  await fake[Symbol.asyncDispose]();
});

/** Lets AI suggest for a new invoice while the fake answers `answer`; answers its id. */
function runAnswered(answer: FakeAnswer) {
  fake.answerWith(answer);
  return suggestedUpload(ps);
}

/** The last settings problem's line, as the `connection` call answers it to the Owner. */
const lastProblem = async () =>
  ((await connectionOf(ps)) as { lastProblem: { line: string } | null }).lastProblem?.line ?? null;

describe('the last settings problem', slow, () => {
  it('is kept for a refused key', async () => {
    await runAnswered('keyRefused');

    expect(await lastProblem()).toBe('Your API key was refused.');
  });

  it('is not kept for a problem with one document only, or a busy provider', async () => {
    await runAnswered('refusal');
    await runAnswered({ serverError: 503 });

    expect(await lastProblem()).toBeNull();
  });

  it('stops nothing: the next document asks on its own', async () => {
    await runAnswered('keyRefused');
    const before = fake.received.length;

    const id = await runAnswered({ answer: invoiceAnswer });

    expect(fake.received).toHaveLength(before + 1);
    expect(await suggestionsByKind(ps, id)).toMatchObject({
      title: { value: invoiceAnswer.title },
    });
  });

  it('is hidden once the connection settings are saved changed', async () => {
    await runAnswered('keyRefused');

    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), apiKey: 'sk-test-new-key-1234' });

    expect(await lastProblem()).toBeNull();
  });

  it('stays while only other settings change', async () => {
    await runAnswered('keyRefused');

    await ps.plugin.saveSettings({ ...fakeSettings(fake.address), autoSuggest: false });

    expect(await lastProblem()).toBe('Your API key was refused.');
  });

  it('is cleared by a later run the provider answers', async () => {
    await runAnswered('keyRefused');

    await runAnswered({ answer: invoiceAnswer });

    expect(await lastProblem()).toBeNull();
  });

  it('is cleared by a Test connection the provider answers', async () => {
    await runAnswered('keyRefused');
    fake.answerWith({ answer: { ok: true } });

    expect(await testConnectionOf(ps)).toMatchObject({ line: 'Connected: llama3.2 answered.' });

    expect(await lastProblem()).toBeNull();
  });
});
