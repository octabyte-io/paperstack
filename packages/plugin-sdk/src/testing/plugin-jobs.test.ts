import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { describe, expect, it } from 'vitest';

import { definePlugin, type HandlerContext, ItemFailed, type JobRunFacts } from '../index.js';
import { createTestEnvironment } from './index.js';

// Plugin commands and the plugin jobs behind them in the test environment: pressing a command as a
// person, the jobs the plugin starts itself, how `settle()` works their runs, and `ps.jobRuns()`.

const manifest = {
  name: 'tidier',
  version: '1.0.0',
  displayName: 'Tidier',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: ['document.created'],
  jobs: [
    { key: 'tidy', label: 'Tidy documents' },
    { key: 'one', label: 'One thing' },
  ],
  commands: [
    {
      key: 'tidy-all',
      label: 'Tidy everything',
      description: 'Tidies every document.',
      job: 'tidy',
      input: { pages: 3 },
    },
  ],
};

const file = (name: string) => new File([`The text of ${name}`], name, { type: 'text/plain' });

describe('pressing a plugin command', () => {
  it('starts the command’s job as the person who pressed it, worked by settle()', async () => {
    const seen: { run: JobRunFacts; input: unknown; item: string }[] = [];
    const plugin = definePlugin({
      jobs: {
        tidy: {
          items: () => Promise.resolve(['a', 'b']),
          run: (item, input, ctx) => {
            seen.push({ run: ctx.run, input, item });
            return Promise.resolve();
          },
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });
    const admin = await ps.addPerson({ name: 'Ada Admin', role: 'admin' });

    const pressed = await ps.plugin.pressCommand('tidy-all', { by: admin });
    expect(pressed).toMatchObject({ job: 'tidy', command: 'tidy-all', status: 'waiting' });
    await ps.settle();

    const startedBy = { id: expect.any(String) as string, name: 'Ada Admin' };
    expect(seen).toEqual([
      { run: { id: pressed.id, job: 'tidy', startedBy }, input: { pages: 3 }, item: 'a' },
      { run: { id: pressed.id, job: 'tidy', startedBy }, input: { pages: 3 }, item: 'b' },
    ]);
    expect(ps.jobRuns()).toEqual([
      {
        id: pressed.id,
        job: 'tidy',
        status: 'finished',
        startedHow: 'command',
        input: { pages: 3 },
        command: 'tidy-all',
        startedBy,
        items: ['a', 'b'],
        itemCount: 2,
        doneCount: 2,
        failedCount: 0,
        problem: null,
        failedItems: [],
      },
    ]);
  });

  it('presses as the Owner when no one is named, and as ps.person', async () => {
    const plugin = definePlugin({
      jobs: { tidy: { run: () => Promise.resolve() }, one: { run: () => Promise.resolve() } },
    });
    await using ps = await createTestEnvironment({
      plugin,
      manifest: {
        ...manifest,
        commands: [
          ...manifest.commands,
          { key: 'one', label: 'One', description: 'Does one thing.', job: 'one' },
        ],
      },
    });

    await ps.plugin.pressCommand('tidy-all');
    await ps.plugin.pressCommand('one', { by: ps.person });

    const [first, second] = ps.jobRuns();
    expect(first?.startedBy).toEqual({ id: expect.any(String) as string, name: 'Omar Ali' });
    expect(second?.startedBy).toEqual(first?.startedBy);
  });

  it('refuses a Member and a Viewer with the real 403 not_allowed, starting nothing', async () => {
    const plugin = definePlugin({ jobs: { tidy: { run: () => Promise.resolve() } } });
    await using ps = await createTestEnvironment({ plugin, manifest });

    for (const role of ['member', 'viewer'] as const) {
      const person = await ps.addPerson({ name: `A ${role}`, role });
      const refused: unknown = await ps.plugin
        .pressCommand('tidy-all', { by: person })
        .catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(PaperStackError);
      expect(refused).toMatchObject({ status: 403, code: 'not_allowed' });
    }
    expect(ps.jobRuns()).toEqual([]);
  });

  it('refuses a command the manifest doesn’t list, a plugin that is off, and a second press while the run is live', async () => {
    const plugin = definePlugin({ jobs: { tidy: { run: () => Promise.resolve() } } });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await expect(ps.plugin.pressCommand('nope')).rejects.toMatchObject({
      status: 404,
      code: 'plugin_command_not_found',
    });
    await ps.plugin.pressCommand('tidy-all');
    await expect(ps.plugin.pressCommand('tidy-all')).rejects.toMatchObject({
      status: 409,
      code: 'plugin_command_running',
      detail: 'Tidy everything is running already.',
    });
    await ps.settle();
    await ps.plugin.pressCommand('tidy-all');
    await ps.plugin.disable();
    await expect(ps.plugin.pressCommand('tidy-all')).rejects.toMatchObject({
      status: 409,
      code: 'plugin_off',
    });
    expect(ps.jobRuns().map(({ status }) => status)).toEqual(['finished', 'stopped']);
  });

  it('refuses while a required setting is empty, with 409 plugin_needs_settings', async () => {
    const plugin = definePlugin({ jobs: { tidy: { run: () => Promise.resolve() } } });
    await using ps = await createTestEnvironment({
      plugin,
      manifest: {
        ...manifest,
        settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
      },
    });

    await expect(ps.plugin.pressCommand('tidy-all')).rejects.toMatchObject({
      status: 409,
      code: 'plugin_needs_settings',
      problem: { settings: ['apiKey'] },
    });
  });
});

describe('working a job run', () => {
  it('tries an item that keeps failing 5 times, ItemFailed once, and lists each failed item', async () => {
    const tries: string[] = [];
    const plugin = definePlugin({
      jobs: {
        tidy: {
          items: () => Promise.resolve(['fine', 'broken', 'gone', 'fine']),
          run: (item) => {
            tries.push(item);
            if (item === 'broken') return Promise.reject(new Error('Can’t tidy broken'));
            if (item === 'gone') return Promise.reject(new ItemFailed('gone is gone'));
            return Promise.resolve();
          },
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.plugin.pressCommand('tidy-all');
    await ps.settle();

    expect(tries).toEqual(['fine', 'broken', 'broken', 'broken', 'broken', 'broken', 'gone']);
    expect(ps.jobRuns()).toMatchObject([
      {
        status: 'finished_with_failures',
        itemCount: 3,
        doneCount: 1,
        failedCount: 2,
        failedItems: [
          { item: 'broken', error: 'Can’t tidy broken' },
          { item: 'gone', error: 'gone is gone' },
        ],
      },
    ]);
  });

  it('fails a run whose listing step keeps failing, or that has no code', async () => {
    let listings = 0;
    const plugin = definePlugin({
      jobs: {
        tidy: {
          items: () => {
            listings += 1;
            return Promise.reject(new Error('No list today'));
          },
          run: () => Promise.resolve(),
        },
      },
    });
    await using ps = await createTestEnvironment({
      plugin,
      manifest: {
        ...manifest,
        commands: [
          ...manifest.commands,
          { key: 'one', label: 'One', description: 'Does one thing.', job: 'one' },
        ],
      },
    });

    await ps.plugin.pressCommand('tidy-all');
    await ps.plugin.pressCommand('one');
    await ps.settle();

    expect(listings).toBe(5);
    expect(ps.jobRuns()).toMatchObject([
      { status: 'failed', problem: 'The listing step failed: No list today', itemCount: 0 },
      { status: 'failed', problem: 'The plugin has no code for this job.' },
    ]);
  });

  it('runs a job an event handler starts in the same settle(), after the events', async () => {
    const steps: string[] = [];
    const plugin = definePlugin({
      events: {
        'document.created': async (event, ctx) => {
          steps.push(`heard ${event.subject.id}`);
          await ctx.jobs.start('one', { id: event.subject.id });
        },
      },
      jobs: {
        one: {
          run: (item, input) => {
            steps.push(`ran ${item} ${JSON.stringify(input)}`);
            return Promise.resolve();
          },
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    const a = await ps.person.documents.upload({ body: { file: file('A.txt') } });
    const b = await ps.person.documents.upload({ body: { file: file('B.txt') } });
    await ps.settle();

    expect(steps).toEqual([
      `heard ${a.id}`,
      `heard ${b.id}`,
      `ran one {"id":"${a.id}"}`,
      `ran one {"id":"${b.id}"}`,
    ]);
    expect(ps.jobRuns()).toMatchObject([
      { status: 'finished', startedHow: 'event', startedBy: null, command: null },
      { status: 'finished', startedHow: 'event', startedBy: null, command: null },
    ]);
  });

  it('runs the jobs onEnable starts once the plugin is on, and drops them when onEnable fails', async () => {
    let fail = true;
    const plugin = definePlugin({
      onEnable: async (ctx) => {
        await ctx.jobs.start('one');
        if (fail) throw new Error('Not today');
      },
      jobs: { one: { run: () => Promise.resolve() } },
    });
    await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });

    await expect(ps.plugin.enable()).rejects.toThrow('Not today');
    expect(ps.jobRuns()).toEqual([]);
    fail = false;
    await ps.plugin.enable();
    await ps.settle();

    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', startedHow: 'turn_on' }]);
  });
});

describe('ctx.jobs.start', () => {
  /** What `start` answered or threw, from an event handler. */
  const startsFrom = async (start: (ctx: HandlerContext) => Promise<unknown>[]) => {
    const outcomes: unknown[] = [];
    const plugin = definePlugin({
      events: {
        'document.created': async (_, ctx) => {
          for (const each of start(ctx)) {
            outcomes.push(await each.catch((error: unknown) => (error as Error).message));
          }
        },
      },
      jobs: { one: { run: () => Promise.resolve() } },
    });
    const ps = await createTestEnvironment({ plugin, manifest });
    await ps.person.documents.upload({ body: { file: file('A.txt') } });
    await ps.settle();
    return { ps, outcomes };
  };

  it('refuses a job the manifest doesn’t list, input over 64 KB, input that isn’t plain JSON and a bad key', async () => {
    const { outcomes } = await startsFrom((ctx) => [
      ctx.jobs.start('nope'),
      ctx.jobs.start(''),
      ctx.jobs.start('one', 'x'.repeat(64 * 1024)),
      ctx.jobs.start('one', { when: new Date() } as never),
      ctx.jobs.start('one', null, { key: 'k'.repeat(201) }),
      ctx.jobs.start('one', null, { key: '' }),
    ]);

    expect(outcomes).toEqual([
      'The plugin’s manifest lists no job nope.',
      'ctx.jobs.start needs the key of one of the manifest’s jobs.',
      'The job’s input is over 64 KB; pass ids, not whole documents.',
      'The job’s input must be plain JSON (text, numbers, true or false, null, lists and plain objects); input.when isn’t.',
      'The key of a job start must be text of 1 to 200 characters.',
      'The key of a job start must be text of 1 to 200 characters.',
    ]);
  });

  it('answers the live run with the same key instead of starting another', async () => {
    const { ps, outcomes } = await startsFrom((ctx) => [
      ctx.jobs.start('one', null, { key: 'same' }),
      ctx.jobs.start('one', null, { key: 'same' }),
      ctx.jobs.start('one', null, { key: 'other' }),
    ]);

    expect(outcomes[0]).toBe(outcomes[1]);
    expect(outcomes[2]).not.toBe(outcomes[0]);
    expect(ps.jobRuns()).toHaveLength(2);
    await ps.close();
  });

  it('throws Too many runs waiting past 1,000 live runs, a start with a live key still answered', async () => {
    const { ps, outcomes } = await startsFrom((ctx) => [
      ...Array.from({ length: 1000 }, (_, index) =>
        ctx.jobs.start('one', null, { key: String(index) }),
      ),
      ctx.jobs.start('one'),
      ctx.jobs.start('one', null, { key: '7' }),
    ]);

    expect(outcomes[1000]).toBe('Too many runs waiting');
    expect(outcomes[1001]).toBe(outcomes[7]);
    await ps.close();
  });

  it('throws from onInstall, onDisable and inside a job', async () => {
    const thrown: string[] = [];
    const tryStart = async (ctx: Pick<HandlerContext, 'jobs'>) => {
      await ctx.jobs.start('one').catch((error: unknown) => thrown.push((error as Error).message));
    };
    const plugin = definePlugin({
      onInstall: tryStart,
      onDisable: tryStart,
      jobs: { tidy: { run: (_, __, ctx) => tryStart(ctx) }, one: { run: () => Promise.resolve() } },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.plugin.pressCommand('tidy-all');
    await ps.settle();
    await ps.plugin.disable();

    expect(thrown).toEqual([
      'ctx.jobs.start can’t be used in onInstall: a plugin starts its jobs from an event handler or onEnable.',
      'A job can’t start a job.',
      'ctx.jobs.start can’t be used in onDisable: a plugin starts its jobs from an event handler or onEnable.',
    ]);
  });
});

describe('ctx.items.add', () => {
  it('adds items to the run right after the item adding them, dropping ids the run already has', async () => {
    const worked: string[] = [];
    const plugin = definePlugin({
      jobs: {
        tidy: {
          items: () => Promise.resolve(['a', 'b', 'c']),
          async run(item, _, ctx) {
            worked.push(item);
            if (item === 'a') await ctx.items.add(['a1', 'b', 'a2', 'a1']);
            if (item === 'a2') await ctx.items.add(['a3']);
          },
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.plugin.pressCommand('tidy-all');
    await ps.settle();

    expect(worked).toEqual(['a', 'a1', 'a2', 'a3', 'b', 'c']);
    expect(ps.jobRuns()).toMatchObject([
      { status: 'finished', items: worked, itemCount: 6, doneCount: 6 },
    ]);
  });

  it('refuses ids that aren’t text, more than a run may hold, and adding from a listing step', async () => {
    const thrown: string[] = [];
    const note = (error: unknown) => thrown.push((error as Error).message);
    const plugin = definePlugin({
      jobs: {
        tidy: {
          async items(_, ctx) {
            await ctx.items.add(['x']).catch(note);
            return ['a'];
          },
          async run(_, __, ctx) {
            await ctx.items.add([7 as unknown as string]).catch(note);
            await ctx.items
              .add(Array.from({ length: 100_000 }, (___, index) => `p${String(index)}`))
              .catch(note);
          },
        },
      },
    });
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.plugin.pressCommand('tidy-all');
    await ps.settle();

    expect(thrown).toEqual([
      'A listing step can’t add items: it returns them.',
      'ctx.items.add needs a list of item ids, each a string.',
      'Too many items (most is 100,000)',
    ]);
    expect(ps.jobRuns()).toMatchObject([{ status: 'finished', items: ['a'], itemCount: 1 }]);
  });
});
