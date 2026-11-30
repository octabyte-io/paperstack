// Type tests: what a plugin author may write with the `/testing` entry, checked by the compiler.
import type {
  PaperStack,
  PaperStackEvent,
  PaperStackEventVersion,
} from '@octabyte-io/paperstack-api-client';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { describe, expectTypeOf, it } from 'vitest';

import { definePlugin, type JsonValue } from '../index.js';
import {
  type ApiCallMade,
  createTestEnvironment,
  type FailedEvent,
  type ListActionOptions,
  type NewPerson,
  type PluginCallOptions,
  type PluginLogLine,
  type TestEnvironment,
  type TestPlugin,
  type TestJobRun,
  type TestSettings,
  type WhichVersion,
} from './index.js';

const manifest = { name: 'my-plugin', version: '1.0.0' };

describe('createTestEnvironment', () => {
  it('takes the plugin and its manifest, and answers a test environment', () => {
    expectTypeOf(createTestEnvironment({ plugin: definePlugin({}), manifest })).toEqualTypeOf<
      Promise<TestEnvironment>
    >();
  });

  it('takes a plugin with its own settings shape', () => {
    const plugin = definePlugin<{ pdfTag: string }>({
      onEnable: (ctx) => {
        expectTypeOf(ctx.settings.pdfTag).toEqualTypeOf<string>();
        return Promise.resolve();
      },
    });

    expectTypeOf(
      createTestEnvironment({ plugin, manifest }),
    ).resolves.toEqualTypeOf<TestEnvironment>();
  });

  it('may leave the plugin off', () => {
    expectTypeOf(
      createTestEnvironment({ plugin: definePlugin({}), manifest, enabled: false }),
    ).resolves.toEqualTypeOf<TestEnvironment>();
  });

  it('takes settings and secrets by key, null clearing one', () => {
    expectTypeOf(
      createTestEnvironment({
        plugin: definePlugin({}),
        manifest,
        settings: { pdfTag: 'PDF', pages: 3, loud: true, languages: ['eng'], apiKey: null },
      }),
    ).resolves.toEqualTypeOf<TestEnvironment>();
    // @ts-expect-error a setting is text, a number, on or off, a list of text, or null
    void createTestEnvironment({ plugin: definePlugin({}), manifest, settings: { tags: [1] } });
  });

  it('needs both the plugin and the manifest', () => {
    // @ts-expect-error the manifest is missing
    void createTestEnvironment({ plugin: definePlugin({}) });
    // @ts-expect-error the plugin is missing
    void createTestEnvironment({ manifest });
  });
});

describe('TestEnvironment', () => {
  it('gives plugin data as a Drizzle handle like ctx.db, in either organization', () => {
    // This file's program includes the `/data` entry, which makes `ctx.db` Drizzle's handle.
    expectTypeOf<TestEnvironment['db']>().toExtend<NodePgDatabase>();
    expectTypeOf<ReturnType<TestEnvironment['dbIn']>>().toExtend<NodePgDatabase>();
    expectTypeOf<TestEnvironment['failDatabase']>().toEqualTypeOf<(error?: Error) => void>();
  });

  it('gives the person as the real api-client', () => {
    expectTypeOf<TestEnvironment['person']>().toEqualTypeOf<PaperStack>();
  });

  it('adds an Admin, Member or Viewer as another real api-client, never a second Owner', () => {
    expectTypeOf<TestEnvironment['addPerson']>().toEqualTypeOf<
      (person: NewPerson) => Promise<PaperStack>
    >();
    expectTypeOf<NewPerson['role']>().toEqualTypeOf<'admin' | 'member' | 'viewer'>();
  });

  it('sets a document’s text by its id, for its current version or the one named by number', () => {
    expectTypeOf<TestEnvironment['setText']>().toEqualTypeOf<
      (documentId: string, text: string, which?: WhichVersion) => void
    >();
    expectTypeOf<WhichVersion>().toEqualTypeOf<{ readonly version?: number }>();
  });

  it('gives the plugin’s calls and log lines as plain, read-only lists', () => {
    expectTypeOf<TestEnvironment['apiCalls']>().toEqualTypeOf<readonly ApiCallMade[]>();
    expectTypeOf<ApiCallMade>().toEqualTypeOf<{
      readonly method: string;
      readonly path: string;
      readonly status: number;
      readonly code: string | null;
    }>();
    expectTypeOf<TestEnvironment['log']>().toEqualTypeOf<readonly PluginLogLine[]>();
    expectTypeOf<PluginLogLine>().toEqualTypeOf<{
      readonly level: 'info' | 'warn' | 'error';
      readonly message: string;
    }>();
  });

  it('gives each failed event with its tries and error, as a plain, read-only list', () => {
    expectTypeOf<TestEnvironment['failedEvents']>().toEqualTypeOf<readonly FailedEvent[]>();
    expectTypeOf<FailedEvent['tries']>().toEqualTypeOf<number>();
    expectTypeOf<FailedEvent['error']>().toEqualTypeOf<string>();
    expectTypeOf<FailedEvent['event']['name']>().toEqualTypeOf<PaperStackEvent['name']>();
  });

  it('sends an event by hand, at any of its versions', () => {
    type Sent = Parameters<TestEnvironment['sendEvent']>[0];
    expectTypeOf<
      PaperStackEvent<'document.created', PaperStackEventVersion<'document.created'>>
    >().toExtend<Sent>();
    expectTypeOf<PaperStackEvent<'folder.moved'>>().toExtend<Sent>();
    expectTypeOf<TestEnvironment['sendEvent']>().returns.toEqualTypeOf<Promise<void>>();
  });

  it('turns the plugin on and off, runs its hooks and saves its settings', () => {
    expectTypeOf<TestPlugin['state']>().toEqualTypeOf<'on' | 'off' | 'needs_settings'>();
    expectTypeOf<TestPlugin['install']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<TestPlugin['enable']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<TestPlugin['disable']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<TestPlugin['saveSettings']>().parameter(0).toEqualTypeOf<TestSettings>();
  });

  it('runs a plugin call on a document (or on none, for a settings call) as a person, answering plain JSON', () => {
    expectTypeOf<TestPlugin['call']>().toEqualTypeOf<
      (name: string, options: PluginCallOptions) => Promise<JsonValue>
    >();
    expectTypeOf<PluginCallOptions>().toEqualTypeOf<{
      readonly where?: 'document' | 'settings';
      readonly documentId?: string;
      readonly input?: JsonValue;
      readonly as: PaperStack;
    }>();
    expectTypeOf<TestEnvironment['plugin']>().toEqualTypeOf<TestPlugin>();
  });

  it('starts a list action on documents as a person, answering the run it started', () => {
    expectTypeOf<TestPlugin['startListAction']>().toEqualTypeOf<
      (key: string, options: ListActionOptions) => Promise<TestJobRun>
    >();
    expectTypeOf<ListActionOptions>().toEqualTypeOf<{
      readonly documentIds: readonly string[];
      readonly by?: PaperStack;
    }>();
    expectTypeOf<TestJobRun['startedHow']>().toEqualTypeOf<
      'command' | 'list_action' | 'event' | 'turn_on'
    >();
    expectTypeOf<TestJobRun['items']>().toEqualTypeOf<readonly string[]>();
  });

  it('asks the fact lines on a document as a person, each text or null by its key', () => {
    expectTypeOf<TestPlugin['facts']>().toEqualTypeOf<
      (
        documentId: string,
        options: { readonly as: PaperStack },
      ) => Promise<Record<string, string | null>>
    >();
  });

  it('settles and closes, and works with `await using`', () => {
    expectTypeOf<TestEnvironment['settle']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<TestEnvironment['close']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<TestEnvironment>().toExtend<AsyncDisposable>();
  });
});
