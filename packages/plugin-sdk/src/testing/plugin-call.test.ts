import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin, GiveUp } from '../index.js';
import { createTestEnvironment, type TestEnvironment } from './index.js';

// What `ps.plugin.call` adds on its own, past the refusals the shared call checks prove on both
// sides: the person handed to the call, the call's own API calls and log lines in the plain
// lists, and the answer when twenty calls run already.

const manifest = {
  name: 'my-plugin',
  version: '1.0.0',
  displayName: 'My plugin',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  calls: [
    { key: 'hello', label: 'Say hello', kind: 'read' },
    { key: 'title', label: 'Read the title', kind: 'read' },
    { key: 'holds', label: 'Hold on', kind: 'read' },
    { key: 'gives-up', label: 'Give up', kind: 'read' },
    { key: 'throws', label: 'Throw', kind: 'read' },
  ],
};

/** The `holds` calls waiting to answer. */
const waiting: (() => void)[] = [];
/** Lets every waiting `holds` call answer. */
const letGo = () => {
  for (const resolve of waiting.splice(0)) resolve();
};
const held = () =>
  new Promise<void>((resolve) => {
    waiting.push(resolve);
  });

const plugin = definePlugin({
  calls: {
    hello: (call) => Promise.resolve({ message: `Hello from my-plugin to ${call.person.name}` }),
    title: async (call, ctx) => {
      if (call.where !== 'document') throw new Error('title runs on a document');
      const document = await ctx.api.documents.get({ path: { id: call.documentId } });
      ctx.log.info(`Read ${document.title}`);
      await ctx.api.me.get().catch(() => undefined);
      return { title: document.title, input: call.input, role: call.person.role };
    },
    holds: async () => {
      await held();
      return 'let go';
    },
    'gives-up': () => Promise.reject(new GiveUp('This document has no text yet')),
    throws: () => Promise.reject(new Error('The greeting service is busy')),
  },
});

const text = (name: string) =>
  new File([`${name} ${crypto.randomUUID()}`], name, {
    type: 'text/plain',
  });

/** Uploads Invoice.txt as the Owner of `ps`; answers its id. */
async function uploaded(ps: TestEnvironment): Promise<string> {
  const { id } = await ps.person.documents.upload({ body: { file: text('Invoice.txt') } });
  return id;
}

describe('a plugin call in the test environment', () => {
  it('answers what the plugin answered, the person handed to it', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);

    const answer = await ps.plugin.call('hello', { documentId, as: ps.person });

    expect(answer).toEqual({ message: 'Hello from my-plugin to Omar Ali' });
  });

  it('runs as the person it is given, with the input the screen sent', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);
    const member = await ps.addPerson({ name: 'Max Mill', role: 'member' });

    const answer = await ps.plugin.call('title', {
      documentId,
      input: { asked: 'title' },
      as: member,
    });

    expect(answer).toEqual({
      title: 'Invoice',
      input: { asked: 'title' },
      role: 'member',
    });
  });

  it('lists the call’s own API calls in ps.apiCalls and its log lines in ps.log', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);

    await ps.plugin.call('title', { documentId, as: ps.person });

    expect(ps.apiCalls).toEqual([
      { method: 'GET', path: `/api/v1/documents/${documentId}`, status: 200, code: null },
      { method: 'GET', path: '/api/v1/me', status: 403, code: 'not_for_plugins' },
    ]);
    expect(ps.log).toEqual([{ level: 'info', message: 'Read Invoice' }]);
  });

  it('answers a call that gave up as the real api does, never throwing it any other way', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);

    const refused = await ps.plugin
      .call('gives-up', { documentId, as: ps.person })
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(PaperStackError);
    expect(refused).toMatchObject({
      status: 502,
      code: 'plugin_call_failed',
      detail: 'This document has no text yet',
    });
  });

  it('answers a call that threw as 502 plugin_call_failed, what it threw as the cause', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);

    const refused = await ps.plugin
      .call('throws', { documentId, as: ps.person })
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(PaperStackError);
    expect(refused).toMatchObject({
      status: 502,
      code: 'plugin_call_failed',
      detail: 'Throw of My plugin failed.',
      cause: new Error('The greeting service is busy'),
    });
  });

  it('refuses a 21st call while 20 run with 429 plugin_too_many_calls', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);
    const running = Array.from({ length: 20 }, () =>
      ps.plugin.call('holds', { documentId, as: ps.person }),
    );

    const refused = await ps.plugin
      .call('hello', { documentId, as: ps.person })
      .catch((error: unknown) => error);
    letGo();

    expect(refused).toMatchObject({ status: 429, code: 'plugin_too_many_calls' });
    expect(await Promise.all(running)).toEqual(Array.from({ length: 20 }, () => 'let go'));
    await expect(ps.plugin.call('hello', { documentId, as: ps.person })).resolves.toBeDefined();
  });

  it('refuses a plugin held off by an empty required setting with 409 plugin_needs_settings', async () => {
    const needy = {
      ...manifest,
      settings: [{ key: 'apiKey', label: 'API key', type: 'secret', required: true }],
    };
    await using ps = await createTestEnvironment({ plugin, manifest: needy });
    const documentId = await uploaded(ps);

    const refused = await ps.plugin
      .call('hello', { documentId, as: ps.person })
      .catch((error: unknown) => error);
    await ps.plugin.saveSettings({ apiKey: 'sk-1' });

    expect(refused).toBeInstanceOf(PaperStackError);
    expect(refused).toMatchObject({
      status: 409,
      code: 'plugin_needs_settings',
      detail: 'Fill in API key first.',
      problem: { settings: ['apiKey'] },
    });
    await expect(ps.plugin.call('hello', { documentId, as: ps.person })).resolves.toBeDefined();
  });

  it('fails at once when `as` is no one this environment signed in', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const documentId = await uploaded(ps);
    await using other = await createTestEnvironment({ plugin, manifest });

    await expect(ps.plugin.call('hello', { documentId, as: other.person })).rejects.toThrow(
      'ps.plugin.call runs as ps.person or someone ps.addPerson added in this test environment.',
    );
  });
});
