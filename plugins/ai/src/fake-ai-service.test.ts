// The fake AI server as `pnpm smoke` runs it, a service of its own beside the built images
// (compose.smoke.yaml): AI's worker reaches it over the network, and the smoke script and the
// browser demo, running elsewhere, set its answer and read what it got through its small control
// address, `/fake`, which is never counted as a request to the AI.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type FakeAiServer, startFakeAiServer } from '../testing/fake-ai-server.js';

let fake: FakeAiServer;

beforeEach(async () => {
  fake = await startFakeAiServer();
});

afterEach(async () => {
  await fake[Symbol.asyncDispose]();
});

const control = (path: string) => fake.address.replace(/\/v1$/u, `/fake/${path}`);

const askChat = (key: string) =>
  fetch(`${fake.address}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'llama3.2', messages: [] }),
  });

describe('the fake AI server’s control address', () => {
  it('answers chat requests with the answer set through it', async () => {
    const set = await fetch(control('answer'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { title: 'Invoice INV-2041' } }),
    });
    expect(set.status).toBe(204);

    const asked = (await (await askChat('sk-a')).json()) as {
      choices: { message: { content: string } }[];
    };

    expect(JSON.parse(asked.choices[0]?.message.content ?? '')).toEqual({
      title: 'Invoice INV-2041',
    });
  });

  it('lists the chat requests it got, never its own control requests', async () => {
    await askChat('sk-b');

    const listed = (await (await fetch(control('received'))).json()) as {
      path: string;
      headers: Record<string, string>;
    }[];

    expect(
      listed.map(({ path, headers }) => ({ path, authorization: headers.authorization })),
    ).toEqual([{ path: '/v1/chat/completions', authorization: 'Bearer sk-b' }]);
    expect(fake.received).toHaveLength(1);
  });

  it('holds an answer set with afterMs that long, as a model taking its time', async () => {
    await fetch(control('answer'), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { title: 'Invoice INV-2041' }, afterMs: 300 }),
    });

    const started = performance.now();
    const asked = (await (await askChat('sk-c')).json()) as {
      choices: { message: { content: string } }[];
    };

    expect(performance.now() - started).toBeGreaterThanOrEqual(290);
    expect(JSON.parse(asked.choices[0]?.message.content ?? '')).toEqual({
      title: 'Invoice INV-2041',
    });
  });
});
