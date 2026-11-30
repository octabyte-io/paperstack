// Type tests: what a plugin author may write, checked by the TypeScript compiler.
import { describe, expectTypeOf, it } from 'vitest';

import type { PaperStack, Route } from '@octabyte-io/paperstack-api-client';

import {
  type CallFacts,
  definePlugin,
  type EventEntry,
  type EventHandlers,
  type EventOf,
  type HandlerContext,
  ItemFailed,
  type JobContext,
  type JobStarter,
  type JsonValue,
  type PaperStackEvent,
  type PluginContext,
  type PluginDatabase,
  type PluginSettings,
} from './index.js';

describe('PluginContext', () => {
  it("holds the plugin's name and version, the organization's id, its settings, a logger, an abort signal, ctx.jobs and ctx.db", () => {
    expectTypeOf<PluginContext>().toEqualTypeOf<{
      readonly plugin: { readonly name: string; readonly version: string };
      readonly organization: { readonly id: string };
      readonly settings: Readonly<PluginSettings>;
      readonly log: {
        info(message: string): void;
        warn(message: string): void;
        error(message: string): void;
      };
      readonly signal: AbortSignal;
      readonly jobs: JobStarter;
      readonly db: PluginDatabase;
    }>();
  });

  it('starts a job with ctx.jobs.start, answering the run’s id, with an optional dedupe key', () => {
    type Start = PluginContext['jobs']['start'];
    expectTypeOf<Start>().parameters.toEqualTypeOf<
      [job: string, input?: JsonValue, options?: { readonly key?: string }]
    >();
    expectTypeOf<Start>().returns.toEqualTypeOf<Promise<string>>();
  });

  it('takes only plain JSON as a job’s input', () => {
    const startsIn = async (ctx: PluginContext) => {
      await ctx.jobs.start('tag-existing', { overwrite: false, folders: ['a'], limit: null });
      await ctx.jobs.start('tag-existing', undefined, { key: 'tag-existing' });
      // @ts-expect-error: a date is not plain JSON
      await ctx.jobs.start('tag-existing', { since: new Date() });
    };
    expectTypeOf(startsIn).toBeFunction();
  });
});

describe('ctx.settings', () => {
  it('is a plain read-only record of strings, numbers, booleans and lists, each maybe missing', () => {
    expectTypeOf<PluginContext['settings']>().toEqualTypeOf<{
      readonly [key: string]: string | number | boolean | string[] | undefined;
    }>();
    const writes = (ctx: PluginContext) => {
      // @ts-expect-error: ctx.settings is read-only
      ctx.settings.pdfTag = 'Scans';
    };
    expectTypeOf(writes).toBeFunction();
  });

  it('takes the plugin’s own shape of its settings, passed to definePlugin, in every hook, handler and job', () => {
    interface TagSettings {
      pdfTag: string;
      loud: boolean;
      pages?: number;
    }
    definePlugin<TagSettings>({
      onEnable: (ctx) => {
        expectTypeOf(ctx.settings).toEqualTypeOf<Readonly<TagSettings>>();
        return Promise.resolve();
      },
      events: {
        'document.created': (_event, ctx) => {
          expectTypeOf(ctx.settings.pages).toEqualTypeOf<number | undefined>();
          return Promise.resolve();
        },
      },
      jobs: {
        'tag-existing': {
          run: (_item, _input, ctx) => {
            expectTypeOf(ctx.settings.pdfTag).toEqualTypeOf<string>();
            return Promise.resolve();
          },
        },
      },
    });
  });

  it('refuses a shape whose values no setting kind gives', () => {
    // @ts-expect-error: no setting holds a date
    definePlugin<{ since: Date }>({});
  });
});

describe('JobContext', () => {
  it('is the handler context plus the run (its id, job and the person who clicked, if one did) and ctx.items', () => {
    expectTypeOf<Omit<JobContext, 'run' | 'items'>>().toEqualTypeOf<Omit<HandlerContext, never>>();
    expectTypeOf<JobContext['items']['add']>().toEqualTypeOf<
      (items: readonly string[]) => Promise<void>
    >();
    expectTypeOf<JobContext['run']>().toEqualTypeOf<{
      readonly id: string;
      readonly job: string;
      readonly startedBy: { readonly id: string; readonly name: string } | null;
    }>();
  });
});

describe('HandlerContext', () => {
  it('is the plugin context plus ctx.api, the api-client’s signed-in client', () => {
    expectTypeOf<Omit<HandlerContext, 'api'>>().toEqualTypeOf<Omit<PluginContext, never>>();
    expectTypeOf<HandlerContext['api']>().toEqualTypeOf<PaperStack>();
  });

  it('is not what a hook gets: a hook has no ctx.api', () => {
    expectTypeOf<PluginContext>().not.toHaveProperty('api');
  });
});

describe('definePlugin', () => {
  it('takes any mix of the three hooks and event handlers, or none', () => {
    definePlugin({});
    definePlugin({
      onEnable: (ctx) => {
        ctx.log.info(`on in ${ctx.organization.id}`);
        return Promise.resolve();
      },
    });
    definePlugin({
      onInstall: async () => {},
      onEnable: async () => {},
      onDisable: async () => {},
      events: {},
    });
  });

  it('returns the exact type it was given', () => {
    const plugin = definePlugin({ onInstall: async () => {} });

    expectTypeOf(plugin).toEqualTypeOf<{ readonly onInstall: () => Promise<void> }>();
  });

  it('wants every hook to be async', () => {
    definePlugin({
      // @ts-expect-error: a hook answers a promise
      onInstall: () => {},
    });
  });

  it('types each event handler by its event name', () => {
    definePlugin({
      events: {
        'document.created': (event, ctx) => {
          expectTypeOf(event.name).toEqualTypeOf<'document.created'>();
          expectTypeOf(event.data.versionId).toEqualTypeOf<string>();
          expectTypeOf(ctx).toEqualTypeOf<HandlerContext>();
          expectTypeOf(ctx.api.documents.addTag).toBeFunction();
          return Promise.resolve();
        },
      },
    });
  });

  it('types a handler for a bare name as the one version a bare name hears (on 0.x, the newest)', () => {
    type Created = Parameters<NonNullable<EventHandlers['document.created']>>[0];
    expectTypeOf<Created>().toEqualTypeOf<PaperStackEvent<'document.created', 1>>();
    expectTypeOf<Created['version']>().toEqualTypeOf<1>();
    // Dates come as text, exactly as the event is published.
    expectTypeOf<Created['happenedAt']>().toEqualTypeOf<string>();
    expectTypeOf<Created['doer']['pluginName']>().toEqualTypeOf<string | null>();
  });

  it('types a handler for name@N as exactly version N of that event', () => {
    type Moved = Parameters<NonNullable<EventHandlers['document.moved@1']>>[0];
    expectTypeOf<Moved>().toEqualTypeOf<PaperStackEvent<'document.moved', 1>>();
    expectTypeOf<EventOf<'document.moved@1'>['version']>().toEqualTypeOf<1>();
    definePlugin({
      events: {
        'document.moved@1': (event) => {
          expectTypeOf(event.name).toEqualTypeOf<'document.moved'>();
          expectTypeOf(event.version).toEqualTypeOf<1>();
          return Promise.resolve();
        },
      },
    });
  });

  it('refuses a handler for a version that is not sent, or a malformed one', () => {
    definePlugin({
      events: {
        // @ts-expect-error: document.moved has no version 2 sent
        'document.moved@2': async () => {},
      },
    });
    // @ts-expect-error: a version is a whole number from 1
    expectTypeOf<EventOf<'document.moved@0'>>().toBeObject();
    expectTypeOf<'document.moved@1'>().toExtend<EventEntry>();
    expectTypeOf<'document.moved@v1'>().not.toExtend<EventEntry>();
  });

  it('refuses a handler for a name that is no event', () => {
    definePlugin({
      events: {
        // @ts-expect-error: PaperStack sends no `document.creatd` event
        'document.creatd': async () => {},
      },
    });
  });

  it('takes jobs, each with an item step and an optional listing step, both given the job context', () => {
    definePlugin({
      jobs: {
        'tag-existing': {
          items: (input, ctx) => {
            expectTypeOf(input).toEqualTypeOf<JsonValue>();
            expectTypeOf(ctx).toEqualTypeOf<JobContext>();
            return Promise.resolve(['0193a6f0-0a1b-7c2d-8e3f-4a5b6c7d8e02']);
          },
          run: (item, input, ctx) => {
            expectTypeOf(item).toEqualTypeOf<string>();
            expectTypeOf(input).toEqualTypeOf<JsonValue>();
            expectTypeOf(ctx).toEqualTypeOf<JobContext>();
            return Promise.resolve();
          },
        },
        // With no listing step, a run is a single item.
        'clean-up': { run: async () => {} },
      },
    });
  });

  it('wants a job to have an item step, and its listing step to answer string ids', () => {
    definePlugin({
      jobs: {
        // @ts-expect-error: a job needs `run`
        'clean-up': { items: () => Promise.resolve([]) },
      },
    });
    definePlugin({
      jobs: {
        'tag-existing': {
          // @ts-expect-error: items are string ids
          items: () => Promise.resolve([1, 2]),
          run: async () => {},
        },
      },
    });
  });

  it('takes calls, each given the call’s facts and an event handler’s context, answering plain JSON', () => {
    definePlugin({
      calls: {
        hello: (call, ctx) => {
          expectTypeOf(call).toEqualTypeOf<CallFacts>();
          expectTypeOf(ctx).toEqualTypeOf<HandlerContext>();
          return Promise.resolve({ message: `Hello, ${call.person.name}` });
        },
        quiet: () => Promise.resolve(null),
      },
    });
  });

  it('wants a call to answer plain JSON', () => {
    definePlugin({
      calls: {
        // @ts-expect-error: a date is not plain JSON
        hello: () => Promise.resolve({ at: new Date() }),
      },
    });
  });

  it('refuses a part the SDK does not know, such as a misspelt hook', () => {
    // @ts-expect-error: the hook is `onInstall`
    definePlugin({ onInstal: async () => {} });
  });
});

describe('CallFacts', () => {
  interface Person {
    readonly id: string;
    readonly name: string;
    readonly role: 'owner' | 'admin' | 'member' | 'viewer';
  }

  it('holds where the call runs, its document id (null for a settings call), the input and the person who clicked, as plain facts', () => {
    expectTypeOf<CallFacts>().toEqualTypeOf<
      | {
          readonly where: 'document';
          readonly documentId: string;
          readonly input: JsonValue;
          readonly person: Person;
        }
      | {
          readonly where: 'settings';
          readonly documentId: null;
          readonly input: JsonValue;
          readonly person: Person;
        }
    >();
  });

  it('gives a document id once the code knows it is a document call', () => {
    definePlugin({
      calls: {
        reason: (call) => {
          if (call.where === 'document') expectTypeOf(call.documentId).toEqualTypeOf<string>();
          else expectTypeOf(call.documentId).toEqualTypeOf<null>();
          return Promise.resolve(null);
        },
      },
    });
  });
});

describe('a settings call', () => {
  it('has no way to write plugin settings: ctx.settings is read-only and ctx.api reaches no plugin route', () => {
    definePlugin({
      calls: {
        'clear-history': (_call, ctx) => {
          // @ts-expect-error: ctx.settings is read-only
          ctx.settings.pdfTag = 'Scans';
          expectTypeOf(ctx).not.toHaveProperty('saveSettings');
          expectTypeOf<Extract<Route, `${string} /api/v1/plugins${string}`>>().toBeNever();
          expectTypeOf(ctx.api).not.toHaveProperty('plugins');
          return Promise.resolve(null);
        },
      },
    });
  });
});

describe('ItemFailed', () => {
  it('is an error with the message saying why the item failed', () => {
    expectTypeOf(new ItemFailed('The file is empty')).toExtend<Error>();
    expectTypeOf<ConstructorParameters<typeof ItemFailed>>().toEqualTypeOf<[message: string]>();
  });
});
