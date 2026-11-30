import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin, type HandlerContext } from '../index.js';
import { createTestEnvironment } from './index.js';

/** A tiny plugin as an author writes one: it tags each uploaded PDF "PDF". */
const tagPdfs = definePlugin({
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      if (document.mimeType !== 'application/pdf') return;
      const named = await ctx.api.tags.list({ query: { name: 'PDF' } });
      const tag = named.items[0] ?? (await ctx.api.tags.create({ body: { name: 'PDF' } }));
      await ctx.api.documents.addTag({ path: { id: document.id, tagId: tag.id } });
      ctx.log.info(`Tagged ${document.fileName} PDF`);
    },
  },
});

const manifest = {
  name: 'tag-pdfs',
  version: '1.0.0',
  displayName: 'Tag PDFs',
  paperstack: '^1.0.0',
  scopes: ['documents:write', 'tags:write'],
  events: ['document.created'],
};

const pdf = (name = 'Invoice.pdf') =>
  new File(['%PDF-1.7 made up'], name, { type: 'application/pdf' });

/** A plugin that makes one call on each upload and keeps what it was refused with. */
function refusedPlugin(call: (ctx: HandlerContext) => Promise<unknown>) {
  const refusals: unknown[] = [];
  const plugin = definePlugin({
    events: {
      'document.created': async (_, ctx) => {
        await call(ctx).catch((error: unknown) => refusals.push(error));
      },
    },
  });
  return { plugin, refusals };
}

describe('a plugin under test', () => {
  it('tags an uploaded Invoice.pdf once the test settles', async () => {
    await using ps = await createTestEnvironment({ plugin: tagPdfs, manifest });

    const uploaded = await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    const document = await ps.person.documents.get({ path: { id: uploaded.id } });
    expect(document.tags.map((tag) => tag.name)).toEqual(['PDF']);
  });

  it('does nothing before the test settles', async () => {
    await using ps = await createTestEnvironment({ plugin: tagPdfs, manifest });

    const uploaded = await ps.person.documents.upload({ body: { file: pdf() } });

    const document = await ps.person.documents.get({ path: { id: uploaded.id } });
    expect(document.tags).toEqual([]);
    expect(ps.apiCalls).toEqual([]);
  });

  it('lists every API call the plugin made and every line it logged', async () => {
    await using ps = await createTestEnvironment({ plugin: tagPdfs, manifest });

    const { id } = await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    const [tag] = (await ps.person.tags.list()).items;
    expect(ps.apiCalls).toEqual([
      { method: 'GET', path: `/api/v1/documents/${id}`, status: 200, code: null },
      { method: 'GET', path: '/api/v1/tags', status: 200, code: null },
      { method: 'POST', path: '/api/v1/tags', status: 201, code: null },
      {
        method: 'PUT',
        path: `/api/v1/documents/${id}/tags/${tag?.id ?? ''}`,
        status: 200,
        code: null,
      },
    ]);
    expect(ps.log).toEqual([{ level: 'info', message: 'Tagged Invoice.pdf PDF' }]);
  });

  it('runs the plugin in the test’s own process', async () => {
    const seen: string[] = [];
    const plugin = definePlugin({
      onInstall: () => {
        seen.push('installed');
        return Promise.resolve();
      },
      onEnable: () => {
        seen.push('enabled');
        return Promise.resolve();
      },
      events: {
        'document.created': (event) => {
          seen.push(event.name);
          return Promise.resolve();
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(seen).toEqual(['installed', 'enabled', 'document.created']);
  });

  it('never hands the plugin an event it caused itself', async () => {
    const heard: string[] = [];
    const plugin = definePlugin({
      events: {
        'tag.created': async (event, ctx) => {
          heard.push(event.subject.id);
          await ctx.api.tags.create({ body: { name: `Copy ${String(heard.length)}` } });
        },
      },
    });
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, events: ['tag.created'] },
    });

    await ps.person.tags.create({ body: { name: 'Invoice' } });
    await ps.settle();

    expect(heard).toHaveLength(1);
  });

  it('hands a handler for name@N the event in that version, as the worker does', async () => {
    const heard: string[] = [];
    const plugin = definePlugin({
      events: {
        'document.created@1': (event) => {
          heard.push(`${event.name} v${String(event.version)}`);
          return Promise.resolve();
        },
      },
    });
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, events: ['document.created@1'] },
    });

    await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(heard).toEqual(['document.created v1']);
  });
});

describe('the plugin’s refusals', () => {
  it('refuse a call outside the manifest’s scopes with the real 403 insufficient_scope', async () => {
    const { plugin, refusals } = refusedPlugin((ctx) =>
      ctx.api.tags.create({ body: { name: 'PDF' } }),
    );
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, scopes: ['documents:write'] },
    });

    await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toBeInstanceOf(PaperStackError);
    expect(refusals[0]).toMatchObject({
      status: 403,
      code: 'insufficient_scope',
      problem: { type: 'about:blank', title: 'Forbidden', status: 403 },
    });
    expect((refusals[0] as PaperStackError).headers.get('www-authenticate')).toBe(
      'Bearer realm="paperstack", error="insufficient_scope", scope="tags:write"',
    );
    expect(ps.apiCalls).toEqual([
      { method: 'POST', path: '/api/v1/tags', status: 403, code: 'insufficient_scope' },
    ]);
  });

  it('let a write scope read, as the real api does', async () => {
    const { plugin, refusals } = refusedPlugin((ctx) => ctx.api.tags.list());
    await using ps = await createTestEnvironment({
      plugin,
      manifest: { ...manifest, scopes: ['tags:write'] },
    });

    await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(refusals).toEqual([]);
  });

  it('refuse a person-only call with the real 403 not_for_plugins', async () => {
    const { plugin, refusals } = refusedPlugin((ctx) => ctx.api.me.get());
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(refusals[0]).toMatchObject({ status: 403, code: 'not_for_plugins' });
  });
});

describe('starting a test environment', () => {
  it('fails at once on a broken manifest, with PaperStack’s own message', async () => {
    const broken = Object.fromEntries(
      Object.entries(manifest).filter(([field]) => field !== 'displayName'),
    );

    await expect(createTestEnvironment({ plugin: tagPdfs, manifest: broken })).rejects.toThrow(
      'The plugin’s manifest can’t be read: "displayName" is missing',
    );
  });

  it('fails at once on code that handles an event the manifest doesn’t list', async () => {
    await expect(
      createTestEnvironment({ plugin: tagPdfs, manifest: { ...manifest, events: [] } }),
    ).rejects.toThrow(
      'The plugin tag-pdfs can’t be read: Its code handles document.created, which its manifest doesn’t list',
    );
  });

  it('turns a plugin on and runs its handlers with no needed plugin there', async () => {
    await using ps = await createTestEnvironment({
      plugin: tagPdfs,
      manifest: { ...manifest, requires: { 'auto-tag': '>=1.0.0', ocr: '^1.2.0' } },
    });

    const uploaded = await ps.person.documents.upload({ body: { file: pdf() } });
    await ps.settle();

    expect(ps.plugin.state).toBe('on');
    const document = await ps.person.documents.get({ path: { id: uploaded.id } });
    expect(document.tags.map((tag) => tag.name)).toEqual(['PDF']);
  });

  it.each([
    [
      'a name that isn’t a plugin name',
      { 'Auto Tag': '>=1.0.0' },
      '"requires" names "Auto Tag", which is not a plugin name',
    ],
    [
      'a range that isn’t a range',
      { 'auto-tag': 'newest' },
      '"requires" gives auto-tag the range "newest", which is not a range of versions, such as >=1.0.0',
    ],
    [
      'the plugin itself',
      { 'tag-pdfs': '>=1.0.0' },
      '"requires" names tag-pdfs itself; a plugin can’t need itself',
    ],
  ])('fails at once on requires naming %s, as PaperStack does', async (_, requires, problem) => {
    await expect(
      createTestEnvironment({ plugin: tagPdfs, manifest: { ...manifest, requires } }),
    ).rejects.toThrow(`The plugin’s manifest can’t be read: ${problem}`);
  });
});

describe('closing a test environment', () => {
  it('stops the plugin on close()', async () => {
    let signal: AbortSignal | undefined;
    const plugin = definePlugin({
      onEnable: (ctx) => {
        signal = ctx.signal;
        return Promise.resolve();
      },
    });
    const ps = await createTestEnvironment({ plugin, manifest: { ...manifest, events: [] } });

    expect(signal?.aborted).toBe(false);
    await ps.close();
    expect(signal?.aborted).toBe(true);
  });

  it('stops the plugin at the end of an `await using` block', async () => {
    let signal: AbortSignal | undefined;
    const plugin = definePlugin({
      onEnable: (ctx) => {
        signal = ctx.signal;
        return Promise.resolve();
      },
    });
    {
      await using ps = await createTestEnvironment({
        plugin,
        manifest: { ...manifest, events: [] },
      });
      expect(ps.apiCalls).toEqual([]);
    }
    expect(signal?.aborted).toBe(true);
  });
});
