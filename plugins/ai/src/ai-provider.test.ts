// AI's private provider interface and its one provider, the OpenAI-compatible Chat Completions
// client, against the fake AI server: what the server receives (the address, the key, the request),
// the answer handed back, and the error kind each scripted answer turns into.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type FakeAiServer,
  type FakeAnswer,
  startFakeAiServer,
} from '../testing/fake-ai-server.js';
import { type AskRequest, providerFor } from './ai-provider.js';
import type { ConnectionSettings } from './setup.js';

const key = 'sk-test-4f1c9e2b7a';

const schema = {
  type: 'object',
  properties: { title: { type: 'string' }, description: { type: 'string' } },
  required: ['title', 'description'],
  additionalProperties: false,
};

const suggestion = { title: 'Invoice #1042 from Acme Corporation', description: 'An invoice.' };

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
  fake.answerWith({ answer: suggestion });
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

/** The settings for the fake, as Other server, with `changes` made to them. */
const settings = (changes: Partial<ConnectionSettings> = {}): ConnectionSettings => ({
  provider: 'other',
  address: fake.address,
  model: 'llama3.2',
  apiKey: key,
  ...changes,
});

const request = (changes: Partial<AskRequest> = {}): AskRequest => ({
  instructions: 'Suggest a title and a description.',
  text: 'invoice-1042.pdf\n\nInvoice #1042 from Acme Corporation',
  schema,
  signal: AbortSignal.timeout(20_000),
  ...changes,
});

const ask = (changes: Partial<ConnectionSettings> = {}, asked: Partial<AskRequest> = {}) =>
  providerFor(settings(changes)).ask(request(asked));

describe('the OpenAI-compatible provider', () => {
  it('hands back the parsed answer', async () => {
    expect(await ask()).toEqual(suggestion);
  });

  it('asks the set address for a strict JSON-Schema answer, instructions as the system message', async () => {
    await ask();

    expect(fake.received).toHaveLength(1);
    const [received] = fake.received;
    expect(received).toMatchObject({ method: 'POST', path: '/v1/chat/completions' });
    expect(JSON.parse(received?.body ?? '')).toEqual({
      model: 'llama3.2',
      messages: [
        { role: 'system', content: 'Suggest a title and a description.' },
        { role: 'user', content: 'invoice-1042.pdf\n\nInvoice #1042 from Acme Corporation' },
      ],
      max_completion_tokens: 8000,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'answer', strict: true, schema },
      },
    });
  });

  it('caps the answer at 8,000 tokens, so a server holds back credit for no more than that', async () => {
    await ask();

    expect(JSON.parse(fake.received[0]?.body ?? '')).toMatchObject({
      max_completion_tokens: 8000,
    });
  });

  it('accepts an address ending in a slash', async () => {
    await ask({ address: `${fake.address}/` });

    expect(fake.received.map(({ path }) => path)).toEqual(['/v1/chat/completions']);
  });

  it('sends the key only in the Authorization header, as a Bearer token', async () => {
    await ask();

    expect(fake.received[0]?.headers['authorization']).toBe(`Bearer ${key}`);
    expect(fake.placesOf(key)).toEqual(['authorization header']);
  });

  it('sends no Authorization header when no key is set', async () => {
    await ask({ apiKey: undefined });

    expect(fake.received).toHaveLength(1);
    expect(fake.received[0]?.headers).not.toHaveProperty('authorization');
  });

  it('needs a key with OpenAI, and sends nothing without one', async () => {
    await expect(ask({ provider: 'openai', apiKey: undefined })).rejects.toMatchObject({
      kind: 'fixSettings',
      problem: 'noKey',
    });
  });

  it.each<[string, FakeAnswer, string, string]>([
    ['a rate limit (429)', { busy: true }, 'tryAgainLater', 'busy'],
    ['a server error (500)', { serverError: 500 }, 'tryAgainLater', 'serverError'],
    ['an overloaded server (529)', { serverError: 529 }, 'tryAgainLater', 'serverError'],
    [
      'an answer that is not JSON',
      { content: 'Sure! Here it is.' },
      'tryAgainLater',
      'answerNotMatching',
    ],
    ['an answer off the schema', { answer: { title: 7 } }, 'tryAgainLater', 'answerNotMatching'],
    ['a refused key (401)', 'keyRefused', 'fixSettings', 'keyRefused'],
    [
      'a forbidden key (403)',
      { status: 403, error: { error: 'forbidden' } },
      'fixSettings',
      'keyRefused',
    ],
    ['no credit left', 'outOfCredit', 'fixSettings', 'outOfCredit'],
    ['an unknown model', 'unknownModel', 'fixSettings', 'unknownModel'],
    [
      'Ollama’s unknown model',
      { status: 404, error: { error: 'model "llama9" not found, try pulling it first' } },
      'fixSettings',
      'unknownModel',
    ],
    [
      'a wrong address (a 404 not about the model)',
      { status: 404, error: {} },
      'fixSettings',
      'wrongAddress',
    ],
    ['a schema the server rejects', 'schemaRejected', 'fixSettings', 'noCheckedAnswers'],
    ['a text too long (400)', 'tooLong', 'documentOnly', 'documentRefused'],
    ['a text too large (413)', { status: 413, error: {} }, 'documentOnly', 'documentRefused'],
    ['the AI refusing', 'refusal', 'documentOnly', 'aiRefused'],
    ['an answer cut short', 'cutOff', 'documentOnly', 'answerCutShort'],
  ])('turns %s into %s (%s)', async (_, answer, kind, problem) => {
    fake.answerWith(answer);

    await expect(ask()).rejects.toMatchObject({ kind, problem });
  });

  it.each<[string, FakeAnswer]>([
    ['OpenAI’s insufficient_quota (429)', 'outOfCredit'],
    [
      'a billing_error (402)',
      {
        status: 402,
        error: {
          type: 'error',
          error: { type: 'billing_error', message: 'Credit balance too low.' },
        },
      },
    ],
    [
      'a spending limit 429 with no Retry-After',
      {
        status: 429,
        error: {
          error: { message: 'Budget has been exceeded! Max budget: 10.0', type: 'budget_exceeded' },
        },
      },
    ],
    [
      'a 400 naming a self-set limit',
      {
        status: 400,
        error: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified API usage limits.',
          },
        },
      },
    ],
  ])('recognises %s as out of credit', async (_, answer) => {
    fake.answerWith(answer);

    await expect(ask()).rejects.toMatchObject({ kind: 'fixSettings', problem: 'outOfCredit' });
  });

  it('keeps a rate limit naming no spending limit as busy, with or without a Retry-After', async () => {
    fake.answerWith({ busy: true });
    await expect(ask()).rejects.toMatchObject({ problem: 'busy' });
    fake.answerWith({ busy: true, retryAfterSeconds: 20 });
    await expect(ask()).rejects.toMatchObject({ problem: 'busy' });
  });

  it('never carries the provider’s own error text, which may echo the key', async () => {
    fake.answerWith('keyRefused');

    const error: unknown = await ask().catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toMatch(/Incorrect API key|sk-test/u);
  });

  it('says a server it can’t reach is to try again later', async () => {
    await fake[Symbol.asyncDispose]();

    await expect(ask()).rejects.toMatchObject({ kind: 'tryAgainLater', problem: 'unreachable' });
    fake = await startFakeAiServer();
  });

  it('stops when the signal fires: no answer in time is to try again later', async () => {
    fake.answerWith({ slow: true });

    await expect(ask({}, { signal: AbortSignal.timeout(300) })).rejects.toMatchObject({
      kind: 'tryAgainLater',
      problem: 'timedOut',
    });
  });

  it('ends the try at once on a Retry-After longer than the try, never sleeping', async () => {
    fake.answerWith({ busy: true, retryAfterSeconds: 120 });
    const started = Date.now();

    await expect(ask()).rejects.toMatchObject({
      kind: 'tryAgainLater',
      problem: 'busy',
    });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
