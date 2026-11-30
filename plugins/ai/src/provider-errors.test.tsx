// @vitest-environment jsdom
// What people see when the AI provider fails, run for real on the test environment against the
// fake AI server: each scripted answer gives the "AI suggestions" section PaperStack's own plain
// message; a busy, broken, unreachable or off-shape provider gets the normal 5 tries, while a
// settings problem or one with this document fails at once. The provider's own words never reach
// the section (where they do go is in `suggest-run.test.ts`).
import { sectionProps, type TestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { fakeSettings, invoiceAnswer, slow, startAi, upload } from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';
import ui from './ui.js';

const SuggestionsSection = ui.sections.suggestions;

let fake: FakeAiServer;
let ps: TestEnvironment;

beforeAll(async () => {
  fake = await startFakeAiServer();
  ps = await startAi({ settings: fakeSettings(fake.address) });
});

afterEach(async () => {
  cleanup();
  await ps.plugin.saveSettings(fakeSettings(fake.address));
});

afterAll(async () => {
  await ps.close();
  await fake[Symbol.asyncDispose]();
});

/**
 * Uploads an invoice whose words are read while the fake answers `answer`, and lets AI's run end;
 * answers its id and how many requests the fake got for it.
 */
async function uploadAnswered(answer: FakeAnswer) {
  fake.answerWith(answer);
  const before = fake.received.length;
  const id = await upload(ps, 'invoice-1042.pdf');
  ps.setText(id, 'INVOICE 1042\nAcme Corporation\nTotal due: 1,200.00 EUR');
  await ps.settle();
  return { id, requests: fake.received.length - before };
}

/** Draws the "AI suggestions" section of document `id` for the Owner. */
function drawn(id: string) {
  const document = { id, title: 'invoice-1042', extension: 'pdf', folderId: null, tagIds: [] };
  render(<SuggestionsSection {...sectionProps({ env: ps, document })} />);
}

const settings = 'An Owner or Admin can';

describe('the message for each way the provider fails', slow, () => {
  it.each<[string, FakeAnswer, string]>([
    [
      'a refused key',
      'keyRefused',
      `Your API key was refused. ${settings} check it in Settings → Plugins → AI.`,
    ],
    [
      'an account out of credit',
      'outOfCredit',
      'Your AI account is out of credit or reached its spending limit. Top it up with your provider, then try again.',
    ],
    [
      'an unknown model',
      'unknownModel',
      `The model “llama3.2” wasn’t found. ${settings} change it in Settings → Plugins → AI.`,
    ],
    [
      'a server that can’t give checked answers',
      'schemaRejected',
      `This server or model can’t give checked answers. ${settings} pick another model in Settings → Plugins → AI.`,
    ],
    ['a text too long for the model', 'tooLong', 'This document is too long for the chosen model.'],
    ['a refusal by the AI', 'refusal', 'The AI declined to work on this document.'],
    ['an answer cut short', 'cutOff', 'The AI’s answer was cut short.'],
  ])('fails at once on %s, saying so in the section', async (_, answer, message) => {
    const { id, requests } = await uploadAnswered(answer);

    expect(requests).toBe(1);
    drawn(id);
    expect(await screen.findByText(message)).toBeDefined();
  });

  it.each<[string, FakeAnswer, string]>([
    ['a busy provider', { busy: true }, 'The AI provider was too busy. Try again later.'],
    [
      'a provider that is down',
      { serverError: 503 },
      'The AI provider wasn’t working. Try again later.',
    ],
    [
      'an overloaded provider',
      { serverError: 529 },
      'The AI provider wasn’t working. Try again later.',
    ],
    [
      'answers that don’t fit',
      { content: 'Sure! Here it is.' },
      'The AI kept giving answers that didn’t fit. Try again later.',
    ],
  ])('tries %s 5 times, then says so in the section', async (_, answer, message) => {
    const { id, requests } = await uploadAnswered(answer);

    expect(requests).toBe(5);
    drawn(id);
    expect(await screen.findByText(message)).toBeDefined();
  });

  it('tries a server it can’t reach 5 times, then says so in the section', async () => {
    const gone = await startFakeAiServer();
    await gone[Symbol.asyncDispose]();
    await ps.plugin.saveSettings(fakeSettings(gone.address));

    const { id } = await uploadAnswered({ answer: invoiceAnswer });

    expect(ps.jobRuns().at(-1)?.status).toBe('finished_with_failures');
    drawn(id);
    expect(await screen.findByText('Couldn’t reach the AI server. Try again later.')).toBeDefined();
  });
});

describe('the provider’s own words', slow, () => {
  it('never show in the section, only AI’s own message', async () => {
    const { id } = await uploadAnswered({
      status: 401,
      error: { error: { message: 'Incorrect API key provided: sk-test-****9e2b.' } },
    });

    drawn(id);
    await screen.findByText(/Your API key was refused/u);
    expect(document.body.textContent).not.toMatch(/Incorrect API key/u);
  });
});
