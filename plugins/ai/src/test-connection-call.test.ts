// AI's "Test connection", a settings call on the SDK's test environment, against the fake AI
// server: one tiny real request with the saved settings, answered in one plain line, never the
// provider's own text; refused to a Member.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { slow, startAi, testConnectionOf } from '../testing/ai.js';
import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';

const key = 'sk-test-4f1c9e2b7a';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** AI started on the fake, as Other server, `address` changed or the setting `without` left out. */
const startOnFake = ({ address, without }: { address?: string; without?: string } = {}) => {
  const settings = {
    provider: 'other',
    address: address ?? fake.address,
    model: 'llama3.2',
    apiKey: key,
  };
  const saved = Object.entries(settings).filter(([name]) => name !== without);
  return startAi({ settings: Object.fromEntries(saved) });
};

describe('AI’s Test connection', slow, () => {
  it('says the model answered, after one tiny request asking for a strict { ok: true }', async () => {
    await using ps = await startOnFake();

    expect(await testConnectionOf(ps)).toEqual({
      connected: true,
      line: 'Connected: llama3.2 answered.',
    });
    expect(fake.received).toHaveLength(1);
    const sent = JSON.parse(fake.received[0]?.body ?? '') as Record<string, unknown>;
    expect(sent).toMatchObject({
      model: 'llama3.2',
      response_format: {
        type: 'json_schema',
        json_schema: {
          strict: true,
          schema: {
            type: 'object',
            properties: { ok: { type: 'boolean', enum: [true] } },
            required: ['ok'],
            additionalProperties: false,
          },
        },
      },
    });
  });

  it('sends the key only in the Authorization header, only to the set address', async () => {
    await using ps = await startOnFake();
    await testConnectionOf(ps);

    expect(fake.received.map(({ path }) => path)).toEqual(['/v1/chat/completions']);
    expect(fake.placesOf(key)).toEqual(['authorization header']);
  });

  it('sends no key header when no key is saved', async () => {
    await using ps = await startOnFake({ without: 'apiKey' });

    expect(await testConnectionOf(ps)).toMatchObject({ connected: true });
    expect(fake.received[0]?.headers).not.toHaveProperty('authorization');
  });

  it.each<[FakeAnswer, string]>([
    ['keyRefused', 'The key was refused.'],
    [{ status: 403, error: {} }, 'The key was refused.'],
    ['outOfCredit', 'The account has no credit left.'],
    ['unknownModel', 'This model isn’t on the server.'],
    ['schemaRejected', 'This server or model can’t give checked answers.'],
    [
      { busy: true, retryAfterSeconds: 120 },
      'The server is busy or having trouble. Try again in a moment.',
    ],
    [{ serverError: 500 }, 'The server is busy or having trouble. Try again in a moment.'],
    ['refusal', 'The server answered, but not as asked. Try again, or try another model.'],
    [
      { answer: { ok: false } },
      'The server answered, but not as asked. Try again, or try another model.',
    ],
  ])('answers %j with “%s”', async (answer, line) => {
    fake.answerWith(answer);
    await using ps = await startOnFake();

    expect(await testConnectionOf(ps)).toEqual({ connected: false, line });
  });

  it('says it couldn’t reach the address, one with nothing there or a wrong path', async () => {
    await using ps = await startOnFake({ address: `${fake.address}/nope` });

    expect(await testConnectionOf(ps)).toEqual({
      connected: false,
      line: `Couldn’t reach ${fake.address}/nope.`,
    });
    await fake[Symbol.asyncDispose]();
    await ps.plugin.saveSettings({ address: fake.address });
    expect(await testConnectionOf(ps)).toEqual({
      connected: false,
      line: `Couldn’t reach ${fake.address}.`,
    });
    fake = await startFakeAiServer();
  });

  it('gives up before the call’s 10 seconds run out on a server that doesn’t answer', async () => {
    fake.answerWith({ slow: true });
    await using ps = await startOnFake();
    const started = Date.now();

    expect(await testConnectionOf(ps)).toEqual({
      connected: false,
      line: 'No answer within 10 seconds. A local server may still be loading the model; try again.',
    });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('never answers the provider’s own text, which may echo the key', async () => {
    fake.answerWith('keyRefused');
    await using ps = await startOnFake();

    const answer = JSON.stringify(await testConnectionOf(ps));

    expect(answer).not.toContain('Incorrect API key');
    expect(answer).not.toContain('sk-test');
  });

  it('says what is missing and sends nothing while AI isn’t set up', async () => {
    await using ps = await startOnFake({ without: 'address' });

    expect(await testConnectionOf(ps)).toEqual({
      connected: false,
      line: 'Not set up yet: Other server needs a server address.',
    });
    expect(fake.received).toEqual([]);
  });

  it('answers an Admin, and refuses a Member, sending nothing', async () => {
    await using ps = await startOnFake();
    const admin = await ps.addPerson({ name: 'Omar Ali', role: 'admin' });
    const member = await ps.addPerson({ name: 'Ali Khan', role: 'member' });

    expect(await testConnectionOf(ps, admin)).toMatchObject({ connected: true });
    await expect(testConnectionOf(ps, member)).rejects.toMatchObject({ code: 'not_allowed' });
    expect(fake.received).toHaveLength(1);
  });
});
