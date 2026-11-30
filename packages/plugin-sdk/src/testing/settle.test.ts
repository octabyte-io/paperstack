import type { PaperStackEvent } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin, GiveUp, type HandlerContext } from '../index.js';
import { createTestEnvironment } from './index.js';

// How `settle()` and `sendEvent()` hand events to the plugin: as the worker delivers them, with
// retries whose waits are skipped, and failures kept in `ps.failedEvents`, never thrown.

const manifest = {
  name: 'settling',
  version: '1.0.0',
  displayName: 'Settling',
  paperstack: '^1.0.0',
  scopes: ['documents:write', 'tags:write'],
  events: ['document.created', 'document.updated'],
};

const file = (name: string, type = 'text/plain') =>
  new File([`The text of ${name}`], name, { type });

describe('settle()', () => {
  it('runs different documents side by side, and each document’s events in order', async () => {
    const steps: string[] = [];
    const step = (what: string) => async (event: PaperStackEvent, ctx: HandlerContext) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      steps.push(`start ${what} ${document.fileName}`);
      await ctx.api.tags.list();
      steps.push(`end ${what} ${document.fileName}`);
    };
    const plugin = definePlugin({
      events: { 'document.created': step('created'), 'document.updated': step('updated') },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    const a = await ps.person.documents.upload({ body: { file: file('A.txt') } });
    await ps.person.documents.upload({ body: { file: file('B.txt') } });
    await ps.person.documents.update({ path: { id: a.id }, body: { title: 'A again' } });
    await ps.settle();

    expect(steps.filter((line) => line.endsWith('A.txt'))).toEqual([
      'start created A.txt',
      'end created A.txt',
      'start updated A.txt',
      'end updated A.txt',
    ]);
    expect(steps.indexOf('start created B.txt')).toBeLessThan(steps.indexOf('end created A.txt'));
  });

  it('lets two PDFs race for the PDF tag: one try loses with 409 tag_name_taken and is tried again', async () => {
    const plugin = definePlugin({
      events: {
        'document.created': async (event, ctx) => {
          const named = await ctx.api.tags.list({ query: { name: 'PDF' } });
          const tag = named.items[0] ?? (await ctx.api.tags.create({ body: { name: 'PDF' } }));
          await ctx.api.documents.addTag({ path: { id: event.subject.id, tagId: tag.id } });
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    const first = await ps.person.documents.upload({ body: { file: file('A.pdf') } });
    const second = await ps.person.documents.upload({ body: { file: file('B.pdf') } });
    await ps.settle();

    expect(ps.apiCalls.filter(({ code }) => code !== null)).toEqual([
      { method: 'POST', path: '/api/v1/tags', status: 409, code: 'tag_name_taken' },
    ]);
    for (const { id } of [first, second]) {
      const document = await ps.person.documents.get({ path: { id } });
      expect(document.tags.map(({ name }) => name)).toEqual(['PDF']);
    }
    expect(ps.failedEvents).toEqual([]);
  });

  it('tries a handler that always throws 5 times, without waiting, and lists it once', async () => {
    let tries = 0;
    const plugin = definePlugin({
      events: {
        'document.created': () => {
          tries += 1;
          return Promise.reject(new Error('The tag service is busy'));
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    const { id } = await ps.person.documents.upload({ body: { file: file('A.txt') } });
    const started = Date.now();
    await ps.settle();

    expect(Date.now() - started).toBeLessThan(1000);
    expect(tries).toBe(5);
    expect(ps.failedEvents).toMatchObject([
      {
        event: { name: 'document.created', subject: { kind: 'document', id } },
        tries: 5,
        error: 'The tag service is busy',
      },
    ]);
    expect(ps.failedEvents).toHaveLength(1);
  });

  it('stops at once when the handler gives up, listing its reason', async () => {
    let tries = 0;
    const plugin = definePlugin({
      events: {
        'document.created': () => {
          tries += 1;
          return Promise.reject(new GiveUp('This file is too big to read'));
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.person.documents.upload({ body: { file: file('A.txt') } });
    await ps.settle();

    expect(tries).toBe(1);
    expect(ps.failedEvents).toMatchObject([{ tries: 1, error: 'This file is too big to read' }]);
  });

  it('keeps every failure, one never hiding another, and never throws into the test', async () => {
    const plugin = definePlugin({
      events: {
        'document.created': async (event, ctx) => {
          const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
          throw new GiveUp(`Can’t read ${document.fileName}`);
        },
        'document.updated': () => {
          throw new Error('A handler that throws before it awaits');
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    const { id } = await ps.person.documents.upload({ body: { file: file('A.txt') } });
    await ps.person.documents.upload({ body: { file: file('B.txt') } });
    await ps.person.documents.update({ path: { id }, body: { title: 'A again' } });

    await expect(ps.settle()).resolves.toBeUndefined();
    expect(ps.failedEvents.map(({ event, error }) => `${event.name}: ${error}`).sort()).toEqual([
      'document.created: Can’t read A.txt',
      'document.created: Can’t read B.txt',
      'document.updated: A handler that throws before it awaits',
    ]);
  });
});

describe('what the plugin hears', () => {
  const listening = () => {
    const heard: PaperStackEvent[] = [];
    const hear = (event: PaperStackEvent) => {
      heard.push(event);
      return Promise.resolve();
    };
    const plugin = definePlugin({
      events: { 'document.created': hear, 'document.updated': hear },
    });
    return { plugin, heard };
  };

  it('is nothing while the plugin is off', async () => {
    const { plugin, heard } = listening();
    await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });

    await ps.person.documents.upload({ body: { file: file('A.txt') } });
    await ps.settle();

    expect(heard).toEqual([]);
  });

  it('is only what its manifest lists and its scopes cover', async () => {
    const { plugin, heard } = listening();
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.person.tags.create({ body: { name: 'Invoice' } });
    await ps.settle();

    expect(heard).toEqual([]);
  });
});

describe('sendEvent()', () => {
  const sent = (fields: Partial<PaperStackEvent> = {}): PaperStackEvent =>
    ({
      id: crypto.randomUUID(),
      name: 'document.updated',
      version: 1,
      happenedAt: new Date().toISOString(),
      organizationId: crypto.randomUUID(),
      doer: { kind: 'person', userId: crypto.randomUUID(), pluginName: null },
      subject: { kind: 'document', id: crypto.randomUUID() },
      auditEntryId: null,
      data: { changes: { title: { from: 'Old', to: 'New' } } },
      ...fields,
    }) as PaperStackEvent;

  it('hands the plugin one event as given, such as an older version', async () => {
    const heard: unknown[] = [];
    const plugin = definePlugin({
      events: {
        'document.updated': (event) => {
          heard.push(event);
          return Promise.resolve();
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });
    const older = sent({
      data: { title: 'An older shape' },
    } as unknown as Partial<PaperStackEvent>);

    await ps.sendEvent(older);

    expect(heard).toEqual([older]);
  });

  it('follows the same rules: retried, kept when it fails, never one the plugin caused', async () => {
    let tries = 0;
    const plugin = definePlugin({
      events: {
        'document.updated': () => {
          tries += 1;
          return Promise.reject(new Error('Down'));
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });
    const own = sent({ doer: { kind: 'plugin', userId: null, pluginName: 'settling' } });
    const other = sent();

    await ps.sendEvent(own);
    await ps.sendEvent(other);

    expect(tries).toBe(5);
    expect(ps.failedEvents).toEqual([{ event: other, tries: 5, error: 'Down' }]);
  });
});
