// `createTestEnvironment()`: one organization of a PaperStack kept in memory, with the plugin under
// test installed and on, for a plugin's own tests with any test runner (ADR 0088, ADR 0100). The
// test sets the world up through `ps.person`, the real api-client signed in as the Owner (and any
// people it adds with `ps.addPerson`), lets the plugin work with `await ps.settle()`, and reads
// back through those clients and the plain lists.
import { PaperStack } from '@octabyte-io/paperstack-api-client';

import sdkPackage from '../../package.json' with { type: 'json' };
import { checkManifest } from '../manifest/check-manifest.js';
import { misfitLine, paperstackFit } from '../manifest/paperstack-fit.js';
import type { JsonValue, Plugin, PluginDatabase, SettingsShape } from '../plugin.js';
import type { Role } from '../roles.js';
import { type Presser, pressCommand } from './command-presses.js';
import { type AnyEvent, EventDelivery, type FailedEvent } from './event-delivery.js';
import { endTextReading } from './in-memory/file-text.js';
import { setPluginTextFor } from './in-memory/plugin-text-answers.js';
import { fetchFor } from './in-memory/server.js';
import { type Person, type WhichVersion, World } from './in-memory/world.js';
import type { TestJobRun } from './job-runs.js';
import { startListAction } from './list-action-starts.js';
import { PluginCalls } from './plugin-call.js';
import { pluginDataIn } from './plugin-data-start.js';
import {
  address,
  type ApiCallMade,
  type PluginLogLine,
  type PluginState,
  PluginUnderTest,
} from './plugin-under-test.js';
import type { TestSettings } from './saved-settings.js';

/** The PaperStack version the test environment copies: the SDK's own, which is PaperStack's. */
const paperstackVersion = sdkPackage.version;

/** What {@link createTestEnvironment} is given. */
export interface TestEnvironmentOptions<S extends SettingsShape<S>> {
  /** The plugin, as its main file exports it from `definePlugin`. */
  readonly plugin: Plugin<S>;
  /** The plugin's `manifest.json`, checked as PaperStack checks it. */
  readonly manifest: unknown;
  /**
   * The plugin's settings and secrets, by key, judged as PaperStack judges a save: a value of the
   * wrong kind or a key the manifest doesn't list fails at once. Settings left out take their
   * defaults; while a required one is missing the plugin is held off (`needs_settings`).
   */
  readonly settings?: TestSettings;
  /** `false` leaves the plugin installed but off: `onEnable` hasn't run, and it hears no events. */
  readonly enabled?: boolean;
  /**
   * The plugin's folder, where a plugin that keeps plugin data has its `migrations/`: the current
   * folder when left out, as when the tests run from the plugin's own folder.
   */
  readonly folder?: string;
}

/** Someone {@link TestEnvironment.addPerson} adds: their name and role (the Owner is `ps.person`). */
export interface NewPerson {
  readonly name: string;
  readonly role: Exclude<Role, 'owner'>;
}

/** How {@link TestPlugin.pressCommand} presses a command. */
export interface PressOptions {
  /** Who presses it: `ps.person` (the default) or someone `ps.addPerson` added. */
  readonly by?: PaperStack;
}

/** How {@link TestPlugin.startListAction} starts a list action. */
export interface ListActionOptions {
  /** The selected documents' ids, each once, at most 1,000: the run's job items, in this order. */
  readonly documentIds: readonly string[];
  /** Who starts it: `ps.person` (the default) or someone `ps.addPerson` added. */
  readonly by?: PaperStack;
}

/** What {@link TestPlugin.call} runs a call on, and as whom. */
export interface PluginCallOptions {
  /**
   * Where the call is made from, as its manifest entry's `where` says: `document` (the default
   * when a `documentId` is given) or `settings`, the plugin's settings section, which sends no
   * document.
   */
  readonly where?: 'document' | 'settings';
  /**
   * The document the call's button or section sits on; left out for a settings call (`where:
   * 'settings'`), which runs on no document.
   */
  readonly documentId?: string;
  /** Plain JSON from the plugin's own screen, sent as the browser sends it; null when left out. */
  readonly input?: JsonValue;
  /** Who presses: `ps.person`, or someone `ps.addPerson` added. */
  readonly as: PaperStack;
}

/** The plugin under test, as an admin turns it on and off and saves its settings, and as people
 * use it. */
export interface TestPlugin {
  /**
   * Where it stands: `on`, `off`, or `needs_settings` (turned on, but held off while a required
   * setting is empty: it hears no events and runs no hooks, and comes back by itself once saved).
   */
  readonly state: PluginState;
  /** Runs `onInstall` once, as installing does: it gets only the settings' defaults. */
  install(): Promise<void>;
  /**
   * Turns it on: runs `onEnable` once, then it hears the events sent from now on. Fails, leaving
   * it off, while it is on already, while a required setting is empty, or when `onEnable` fails.
   */
  enable(): Promise<void>;
  /**
   * Turns it off: it hears nothing more, waiting events dropped, then `onDisable` runs once as
   * clean-up. It is off even when that fails, which fails this with the hook's reason.
   */
  disable(): Promise<void>;
  /**
   * Saves settings and secrets as an admin does (`null` clears one back to its default), judged
   * as PaperStack judges a save; the next run gets them.
   */
  saveSettings(values: TestSettings): Promise<void>;
  /**
   * Presses command `key` on the plugin's page as `by`, as PaperStack runs it: a run of the
   * command's job, with its fixed input, saved waiting, `by` as its `ctx.run.startedBy`; `settle()`
   * works it. Refused as the real api refuses it, with its `PaperStackError`: a Member or Viewer
   * (`403 not_allowed`), a command the manifest doesn't list (`404 plugin_command_not_found`), the
   * plugin off or needing settings (`409 plugin_off`, `409 plugin_needs_settings`), the command's
   * last run still waiting or running (`409 plugin_command_running`), or too many live runs
   * (`409 plugin_too_many_runs`).
   */
  pressCommand(key: string, options?: PressOptions): Promise<TestJobRun>;
  /**
   * Runs the plugin's call `name` as `options.as` on `options.documentId` (on none for a settings
   * call), after the api's own checks: the plugin is on and its required settings filled, its
   * manifest lists the call, a document is sent exactly for a document call (`400
   * validation_failed` otherwise), the person's role holds the call's action (`plugins.manage` for
   * a settings call), and, for a document call, the person reaches the document (View for a read
   * call, Edit for a change call) while plugins can see it. Answers what the plugin answered; rejects with the real api's
   * `PaperStackError` when a check refuses or the call fails, as `502 plugin_call_failed`.
   *
   * @example
   * ```ts
   * const answer = await ps.plugin.call('hello', { documentId, as: ps.person });
   * ```
   */
  call(name: string, options: PluginCallOptions): Promise<JsonValue>;
  /**
   * Starts list action `key` on `options.documentIds` as `options.by`, as picking it in the
   * documents list's selection bar does: one new run of the action's job, saved waiting, its job
   * items exactly those ids in that order and its input `{}` (no listing step), `by` as its
   * `ctx.run.startedBy`; `settle()` works it. Refused as the real api refuses it, with its
   * `PaperStackError`, starting nothing: no documents, more than 1,000 or one twice (`400
   * validation_failed`), the plugin off or needing settings (`409 plugin_off`, `409
   * plugin_needs_settings`), an action the manifest doesn't list (`404
   * plugin_list_action_not_found`), a role lacking the action's `needs` (`403 not_allowed`), too
   * many live runs (`409 plugin_too_many_runs`), or any one document not in use, not reached at
   * the level `needs` implies (View, Download, Delete, else Edit) or hidden from plugins (`404
   * document_not_found`).
   *
   * @example
   * ```ts
   * const run = await ps.plugin.startListAction('retag', { documentIds: [first, second] });
   * await ps.settle();
   * ```
   */
  startListAction(key: string, options: ListActionOptions): Promise<TestJobRun>;
  /**
   * The plugin's fact lines on document `documentId`, as the document panel asks them for
   * `options.as`: each line's text by its key, or null when the plugin hides it. Each call the
   * lines name runs once, as `call` runs it. Rejects with the real api's `PaperStackError` when a
   * call is refused or fails, and with an Error naming every line PaperStack would show as
   * "couldn't answer" and why: a value missing, not text or null, over 200 characters or not one
   * line, or an answer that isn't an object from line keys to text or null.
   *
   * @example
   * ```ts
   * expect(await ps.plugin.facts(documentId, { as: ps.person })).toEqual({ tagged: 'PDF' });
   * ```
   */
  facts(
    documentId: string,
    options: { readonly as: PaperStack },
  ): Promise<Record<string, string | null>>;
}

/**
 * A PaperStack kept in memory, with one organization and the plugin under test installed and on.
 * Close it with `ps.close()`, or start it with `await using`; one left open never keeps the test
 * process alive.
 *
 * @example
 * ```ts
 * await using ps = await createTestEnvironment({ plugin, manifest });
 * const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
 * const { id } = await ps.person.documents.upload({ body: { file } });
 * await ps.settle();
 * const document = await ps.person.documents.get({ path: { id } });
 * ```
 */
export interface TestEnvironment extends AsyncDisposable {
  /** The real api-client, signed in as the organization's Owner: set the world up and read it back. */
  readonly person: PaperStack;
  /**
   * Adds someone to the organization as an Admin, Member or Viewer, and answers the real
   * api-client signed in as them: their calls are allowed and refused as the real api's are. Their
   * user id is `(await client.me.get()).user.id`, for giving them access.
   */
  addPerson(person: NewPerson): Promise<PaperStack>;
  /**
   * Sets the file text of document `documentId`'s current version, or of the version `which`
   * names, as if PaperStack had read it from the file: the test environment never reads text out
   * of files itself. As PaperStack does once it reads a version, the first `setText` or `failText`
   * of a version sends `version.text_read` (here with state `read`) with that version's id, by
   * System; a later one only changes what the text reads answer. A new or restored version starts
   * not read yet. PaperStack never reads a JPG or PNG, so a picture's text can't be set, and a
   * version the document doesn't have is refused.
   *
   * ```ts
   * ps.setText(id, 'Invoice 42, due in March');
   * ps.setText(id, 'Invoice 42', { version: 1 }); // an older version's words
   * ```
   */
  setText(documentId: string, text: string, which?: WhichVersion): void;
  /**
   * Marks the file text of document `documentId`'s current version, or of the version `which`
   * names, failed, as if PaperStack had given up reading the file, sending `version.text_read`
   * with state `failed` as `setText` does.
   *
   * ```ts
   * ps.failText(id); // PaperStack couldn't read the current version's words
   * ```
   */
  failText(documentId: string, which?: WhichVersion): void;
  /**
   * Saves `text` as plugin `plugin`'s text (such as `'ocr'`) for document `documentId`'s current
   * version, or for the version `which` names, as if that plugin had handed it in with
   * `ctx.api.versions.setPluginText`: tidied and cut by the api's rules, replacing that plugin's
   * earlier text, and sending `version.text_saved` with that version's id when it changed, which
   * the plugin under test never hears for its own name. A version the document doesn't have is
   * refused.
   *
   * ```ts
   * // OCR hands in version 1's words late, after version 2 was uploaded:
   * ps.setPluginText(id, 'ocr', 'INVOICE INV-2041', { version: 1 });
   * ```
   */
  setPluginText(documentId: string, plugin: string, text: string, which?: WhichVersion): void;
  /**
   * The plugin: turn it on and off, run its hooks, save its settings, press its commands, run its
   * calls as a person.
   */
  readonly plugin: TestPlugin;
  /** Every API call the plugin made, oldest first. */
  readonly apiCalls: readonly ApiCallMade[];
  /** Every line the plugin wrote with `ctx.log`, oldest first, each secret as `[secret]`. */
  readonly log: readonly PluginLogLine[];
  /**
   * The plugin's own data (for a plugin with a `migrations/` folder), as a Drizzle handle like
   * `ctx.db`: used with the plugin's own table objects, it seeds and reads rows as the plugin
   * does, in the organization the plugin works for, which fills itself in.
   */
  readonly db: PluginDatabase;
  /**
   * `ps.db` in another organization, `organizationId` (any uuid): to show that rows don't leak
   * between organizations.
   */
  dbIn(organizationId: string): PluginDatabase;
  /**
   * Makes every following statement of the plugin's `ctx.db` fail with `error`, for failures
   * PGlite can't cause, such as a lost connection; with no error, they work again. `ps.db` is
   * never affected.
   */
  failDatabase(error?: Error): void;
  /** Every event the plugin failed, after its last try or at once when it gave up, oldest first. */
  readonly failedEvents: readonly FailedEvent[];
  /**
   * Every job run of the plugin, oldest first: its status, who started it, and its failed job
   * items with their errors.
   */
  jobRuns(): TestJobRun[];
  /**
   * Hands every waiting event to the plugin, and those its work sends, then works every waiting
   * job run (while the plugin is on), over again until nothing is left, as
   * PaperStack delivers them: only while the plugin is on, only events its manifest lists and its
   * scopes cover, never one it caused itself; each document's events in order, different documents
   * side by side. A failed try is tried again as often as PaperStack tries it, without the waits;
   * `GiveUp` stops at once. A job run's listing step and each of its items are tried as often,
   * and `ItemFailed` fails an item at once. A failure never throws here: read it from
   * `failedEvents` and `jobRuns()`.
   */
  settle(): Promise<void>;
  /**
   * Sends `event` as given, such as an event of an older shape, then settles: it reaches the
   * plugin under the same rules as the events PaperStack sends, only in the version the plugin's
   * manifest entry hears.
   */
  sendEvent(event: AnyEvent): Promise<void>;
  /** Throws the environment away. */
  close(): Promise<void>;
}

/** What a plugin's screen under test reaches in its environment (`sectionProps({ env })`). */
export interface ScreenSide {
  /** The plugin's name and version, from its manifest. */
  readonly plugin: { readonly name: string; readonly version: string };
  /** The plugin's shown name, from its manifest. */
  readonly displayName: string;
  /** The organization's Owner, `ps.person`. */
  readonly owner: Person;
  /** Adds someone to the organization, as `ps.addPerson` does. */
  addPerson(name: string, role: Exclude<Role, 'owner'>): Person;
  /** The `fetch` of `person`'s requests from the plugin's screen: never more than the plugin. */
  fetchOf(person: Person): (request: Request) => Promise<Response>;
  /** Runs the plugin's call `name` as `person`, as `ps.plugin.call` does. */
  call(person: Person, name: string, request: Omit<PluginCallOptions, 'as'>): Promise<JsonValue>;
  /** Whether the manifest's call `name` runs from the settings page, so on no document. */
  onSettings(name: string): boolean;
}

/** Each environment's screen side, out of the environment's own public shape. */
const screenSides = new WeakMap<TestEnvironment, ScreenSide>();

/** The screen side of `env`, or nothing when `env` isn't a test environment. */
export const screenSideOf = (env: TestEnvironment): ScreenSide | undefined => screenSides.get(env);

/** Each environment's in-memory PaperStack, for the SDK's own checks; never handed to authors. */
const worlds = new WeakMap<TestEnvironment, World>();

/** The in-memory PaperStack of `env`, or nothing when `env` isn't a test environment. */
export const worldOf = (env: TestEnvironment): World | undefined => worlds.get(env);

/** The checked manifest, or PaperStack's own message about why it can't be read. */
function checkedManifest(value: unknown) {
  const check = checkManifest(value);
  if (!check.ok) {
    throw new Error(`The plugin’s manifest can’t be read: ${check.problems.join('; ')}`);
  }
  const { manifest } = check;
  const fit = paperstackFit(manifest.paperstack, paperstackVersion);
  if (!fit.fits) {
    throw new Error(misfitLine(manifest.displayName, fit));
  }
  return manifest;
}

/** Refuses a plugin whose code handles an event its manifest doesn't list, as PaperStack does. */
function checkHandlers(plugin: Plugin<never>, name: string, listed: readonly string[]): void {
  const problems = Object.keys(plugin.events ?? {})
    .filter((event) => !listed.includes(event))
    .map((event) => `Its code handles ${event}, which its manifest doesn’t list`);
  if (problems.length > 0) {
    throw new Error(`The plugin ${name} can’t be read: ${problems.join('; ')}`);
  }
}

/**
 * Starts a test environment: one organization with the plugin installed, its `settings` saved,
 * and turned on, its `onInstall` and `onEnable` already run (`enabled: false` leaves it off,
 * `onEnable` not run; a required setting left empty holds it off, `onEnable` not run either).
 * The manifest is checked as PaperStack checks it, and its scopes are the plugin's, all
 * approved; a manifest that can't be read, or settings that don't fit it, fail at once.
 */
export async function createTestEnvironment<S extends SettingsShape<S>>(
  options: TestEnvironmentOptions<S>,
): Promise<TestEnvironment> {
  const manifest = checkedManifest(options.manifest);
  const plugin = options.plugin as Plugin<never>;
  checkHandlers(plugin, manifest.name, manifest.events);
  const data = await pluginDataIn(options.folder ?? process.cwd(), manifest);
  const world = new World();
  const owner = world.addPerson('Omar Ali', 'owner');
  const underTest = new PluginUnderTest(
    plugin,
    manifest,
    world,
    {
      kind: 'plugin',
      name: manifest.name,
      user: { id: crypto.randomUUID(), name: manifest.displayName, deactivated: false },
      scopes: manifest.scopes,
    },
    data?.pluginDatabase(world.organizationId),
  );
  try {
    // Judged before any hook runs, so settings that don't fit fail at once; `onInstall` still
    // gets only the defaults, as a plugin's settings are saved once it is installed.
    underTest.saveSettings(options.settings ?? {});
    await underTest.install();
    if (options.enabled !== false) {
      // A plugin whose required setting is empty is left on but held off, as one whose setting
      // empties is, so a test can see that state.
      if (underTest.needsSettings) underTest.switchOn();
      else await underTest.enable();
    }
  } catch (error) {
    await data?.close();
    throw error;
  }
  const delivery = new EventDelivery(world.events, underTest);
  const noData = () =>
    new Error(
      `ps.db can’t be used: the plugin ${manifest.name} keeps no data, as it ships no migrations (its folder has no migrations/).`,
    );

  /** Each signed-in client handed out, and who it is signed in as. */
  const people = new WeakMap<PaperStack, Presser>();
  const signedIn = (person: typeof owner) => {
    const caller: Presser = { kind: 'person', ...person };
    const client = new PaperStack({
      url: address,
      token: `person-token-${person.user.id}`,
      fetch: fetchFor(world, caller),
    });
    people.set(client, caller);
    return client;
  };
  const person = signedIn(owner);
  const settle = async () => {
    for (;;) {
      await delivery.settle();
      if (underTest.state !== 'on' || !underTest.jobRuns.waiting) return;
      await underTest.jobRuns.workNext(underTest);
    }
  };
  const calls = new PluginCalls(underTest);
  const close = async () => {
    underTest.stop();
    world.events.length = 0;
    await data?.close();
  };
  const through = { name: manifest.name, scopes: manifest.scopes };
  const env: TestEnvironment = {
    person,
    addPerson: ({ name, role }) => {
      if (!['admin', 'member', 'viewer'].includes(role)) {
        const message = `A person is added as an Admin, Member or Viewer, not ${role}: the organization’s one Owner is ps.person.`;
        return Promise.reject(new Error(message));
      }
      return Promise.resolve(signedIn(world.addPerson(name, role)));
    },
    setText: (documentId, text, which) => {
      endTextReading(world, documentId, { state: 'read', text }, which);
    },
    failText: (documentId, which) => {
      endTextReading(world, documentId, { state: 'failed' }, which);
    },
    setPluginText: (documentId, plugin, text, which) => {
      setPluginTextFor(world, documentId, plugin, text, which);
    },
    plugin: {
      get state() {
        return underTest.state;
      },
      install: () => underTest.install(),
      enable: () => underTest.enable(),
      disable: () => underTest.disable(),
      // eslint-disable-next-line @typescript-eslint/require-await -- a bad save rejects, never throws
      saveSettings: async (values) => {
        underTest.saveSettings(values);
      },
      pressCommand: (key, { by = person } = {}) => {
        const presser = people.get(by);
        if (!presser) {
          const message = 'A command is pressed by ps.person or someone ps.addPerson added.';
          return Promise.reject(new Error(message));
        }
        return pressCommand(underTest, presser, key);
      },
      call: (name, { as, where, ...request }) => {
        const person = people.get(as);
        if (person === undefined) {
          const message =
            'ps.plugin.call runs as ps.person or someone ps.addPerson added in this test environment.';
          return Promise.reject(new Error(message));
        }
        if (where === 'settings' && request.documentId !== undefined) {
          const message =
            'A call made from the settings section runs on no document: leave out documentId.';
          return Promise.reject(new Error(message));
        }
        return calls.run(person, name, request);
      },
      startListAction: (key, { documentIds, by = person }) => {
        const starter = people.get(by);
        if (!starter) {
          const message = 'A list action is started by ps.person or someone ps.addPerson added.';
          return Promise.reject(new Error(message));
        }
        return startListAction(underTest, starter, key, documentIds);
      },
      facts: (documentId, { as }) => {
        const asker = people.get(as);
        if (asker === undefined) {
          const message = 'ps.plugin.facts asks as ps.person or someone ps.addPerson added.';
          return Promise.reject(new Error(message));
        }
        return calls.facts(asker, documentId);
      },
    },
    get db() {
      if (!data) throw noData();
      return data.testDatabase(world.organizationId) as PluginDatabase;
    },
    dbIn: (organizationId) => {
      if (!data) throw noData();
      return data.testDatabase(organizationId);
    },
    failDatabase: (error) => {
      if (!data) throw noData();
      data.fail(error);
    },
    apiCalls: underTest.apiCalls,
    log: underTest.log,
    failedEvents: delivery.failed,
    jobRuns: () => underTest.jobRuns.list(),
    settle,
    sendEvent: (event) => {
      const causedBy = event.doer.kind === 'plugin' ? (event.doer.pluginName ?? '') : undefined;
      world.events.push({ event, causedBy, sentAt: world.now().exact });
      return settle();
    },
    close,
    [Symbol.asyncDispose]: close,
  };
  worlds.set(env, world);
  screenSides.set(env, {
    plugin: { name: manifest.name, version: manifest.version },
    displayName: manifest.displayName,
    owner,
    addPerson: (name, role) => world.addPerson(name, role),
    fetchOf: (person) => fetchFor(world, { kind: 'person', ...person, through }),
    call: (person, name, request) => calls.run(person, name, request),
    onSettings: (name) => manifest.calls?.find(({ key }) => key === name)?.where === 'settings',
  });
  return env;
}
