// `sectionProps()`: a plugin section's props for the author's own test, with any test runner and
// any renderer (ADR 0100). Given the test environment (`env`), the section's `api` and its calls
// with no set answer run for real, as the person looking and never more than the plugin (ADR
// 0091); either way the message bridge's two limits a screen must handle are copied (ADR 0106),
// and what the section did comes back as plain lists. No frame or bridge is faked.
import { PaperStack, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { bridgeLimits } from '@paperstack/limits';

import { checkManifest } from '../manifest/check-manifest.js';
import type { JsonValue } from '../plugin.js';
import { type Action, type Role, roleHolds } from '../roles.js';
import type {
  BridgeFailureCode,
  CallOutcome,
  SectionDocument,
  SectionPerson,
  SectionProps,
} from '../ui/section-props.js';
import { setSectionUnderTest } from '../ui/section-under-test.js';
import type { Person } from './in-memory/world.js';
import { address } from './plugin-under-test.js';
import { type ScreenSide, screenSideOf, type TestEnvironment } from './test-environment.js';

/** What a test sets a call to give back: its answer, or a failure with the api's code and message. */
export type SetAnswer =
  | { readonly answer: JsonValue }
  | { readonly failure: { readonly code: string; readonly message: string } };

/** One call a section made, as plain data. */
export interface CallMade {
  readonly name: string;
  readonly input: JsonValue;
}

/** The person looking, with the language of the page they look at. */
export interface TestPerson extends SectionPerson {
  /** The page's language, such as `en`. */
  readonly language: string;
}

/**
 * Where a plugin's screen is drawn: a section in the document's details panel, a tab of
 * that panel (given the same props), or its settings section on its page under Settings →
 * Plugins (given no document, and running only its settings calls).
 */
export type ScreenPoint = 'section' | 'tab' | 'settings';

/** What {@link sectionProps} is given; anything left out has a plain stand-in. */
export interface SectionPropsOptions {
  /** Where the screen is drawn: `section` (the default) or `tab`, both on one document. */
  readonly point?: Exclude<ScreenPoint, 'settings'>;
  /**
   * The test environment (`ps`) the section runs in: its `api` is then the environment's real
   * api-client signed in as the person looking, never more than the person and never more than
   * the plugin's scopes and sight, and a call with no set answer runs the plugin's real call, as
   * `ps.plugin.call` does. The person is added to it with `role` (an Owner is `ps.person`).
   */
  readonly env?: TestEnvironment;
  /** The document the page shows; with `env`, give one of the environment's own. */
  readonly document?: SectionDocument;
  /**
   * The person looking, beside their `role`: an id and a name are filled in when left out (with
   * `env`, the environment gives the id), and `language` is `en`.
   */
  readonly person?: Partial<Omit<TestPerson, 'role'>>;
  /** The person's role, `member` when not given; `can()` follows PaperStack's role rules for it. */
  readonly role?: Role;
  /**
   * Actions the person looking doesn't hold, beside their role: `can()` answers false for each,
   * as for a custom role PaperStack may have one day (no role today edits without `tags.create`).
   * Only `can()` follows it: with `env`, the `api` still answers as the role does.
   */
  readonly cannot?: readonly Action[];
  /** Each call's answer by its name; one with none set runs for real with `env`, else is refused. */
  readonly calls?: Readonly<Record<string, SetAnswer>>;
  /** The plugin's `manifest.json`, giving `plugin` its name and version when `env` isn't given. */
  readonly manifest?: unknown;
  readonly plugin?: SectionProps['plugin'];
}

/**
 * What {@link sectionProps} is given for a settings section: no document, and the person's role is
 * `admin` when not given (only the Owner and Admins see a settings section).
 */
export interface SettingsSectionPropsOptions extends Omit<
  SectionPropsOptions,
  'point' | 'document'
> {
  readonly point: 'settings';
}

/** A section's props for a test, with what the section did to them so far. */
export interface TestSectionProps extends SectionProps {
  readonly person: TestPerson;
  /**
   * The api-client the section calls PaperStack with, as the person looking. Only with `env`:
   * without it, any use fails at once.
   */
  readonly api: PaperStack;
  readonly recorded: Recorded;
}

/** What a screen did to its props so far. */
export interface Recorded {
  /** Every call made, oldest first. */
  readonly calls: readonly CallMade[];
  /** The text of every `toast()` while this was the newest screen's props, oldest first. */
  readonly toasts: readonly string[];
  /** The text of every `copyText()` while this was the newest screen's props, oldest first. */
  readonly copies: readonly string[];
  /** How many times `refresh()` was called. */
  readonly refreshes: number;
}

/**
 * A settings section's props for a test: a section's with no `document`, its `call` running only
 * the plugin's settings calls, as PaperStack's settings page runs them.
 */
export type TestSettingsSectionProps = Omit<TestSectionProps, 'document'>;

/** A request PaperStack's page refused to send, as the message bridge refuses it. */
class BridgeRefusal extends Error {
  override readonly name = 'PaperStackBridgeError';

  // A test's request never waits 30 seconds for an answer, nor does its plugin turn off while it
  // waits, so it is never timed out or turned off.
  constructor(readonly code: Exclude<BridgeFailureCode, 'timed_out' | 'turned_off'>) {
    super(
      code === 'request_too_large'
        ? `The request is larger than ${String(bridgeLimits.mostRequestBytes / 1024)} KB, the most a plugin’s screen may send.`
        : `Too busy: ${String(bridgeLimits.mostWaiting)} requests of this screen are waiting already.`,
    );
  }
}

/** The message bridge's limits on one section's requests: their size, and how many wait at once. */
class Bridge {
  #waiting = 0;

  /** Runs `send` once the request of `bytes` passes the limits; it waits until `send` settles. */
  async send<T>(bytes: number, send: () => Promise<T>): Promise<T> {
    if (this.#waiting >= bridgeLimits.mostWaiting) throw new BridgeRefusal('too_busy');
    if (bytes > bridgeLimits.mostRequestBytes) throw new BridgeRefusal('request_too_large');
    this.#waiting += 1;
    try {
      return await send();
    } finally {
      this.#waiting -= 1;
    }
  }
}

const jsonBytes = (value: JsonValue) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** `api` without `env`, which fails at its first use. */
const noApi = new Proxy(
  {},
  {
    // Not a promise, so handing it on through `await` doesn't count as using it.
    get: (_, key) => {
      if (key === 'then') return undefined;
      throw new Error(
        'The section’s `api` runs only in a test environment: pass `env` (your `ps`) to sectionProps().',
      );
    },
  },
) as unknown as PaperStack;

/** The person looking in `side`'s environment: the Owner, or someone added with `role`. */
function personIn(side: ScreenSide, role: Role, given: SectionPropsOptions['person']): Person {
  if (given?.id !== undefined) {
    throw new Error('With `env`, the person’s id comes from the test environment: leave it out.');
  }
  if (role !== 'owner') return side.addPerson(given?.name ?? 'Sam Lee', role);
  if (given?.name !== undefined) {
    throw new Error('With `env`, the Owner is `ps.person`, already named: leave out the name.');
  }
  return side.owner;
}

/** `manifest`, read as PaperStack reads it. */
function manifestOf(manifest: unknown) {
  const check = checkManifest(manifest);
  if (!check.ok) {
    throw new Error(`The plugin’s manifest can’t be read: ${check.problems.join('; ')}`);
  }
  return check.manifest;
}

/** What is known of the plugin's calls: its shown name, and which calls run from settings. */
interface KnownCalls {
  readonly displayName: string;
  onSettings(name: string): boolean;
}

/** The plugin's calls as `side` or `manifest` tells them; nothing when neither is given. */
function knownCalls(side: ScreenSide | undefined, manifest: unknown): KnownCalls | undefined {
  if (side) return side;
  if (manifest === undefined) return undefined;
  const { displayName, calls = [] } = manifestOf(manifest);
  const settings = new Set(calls.filter(({ where }) => where === 'settings').map(({ key }) => key));
  return { displayName, onSettings: (name) => settings.has(name) };
}

/**
 * A ready props object to draw a plugin section, tab or settings section with in a test, with any
 * test runner. `can()` follows PaperStack's real role rules, `call()` gives back the answers set
 * in `calls` (or, with `env`, runs the rest for real), and `recorded` lists every call made and
 * toast shown and counts every refresh as plain data, for the runner's own `expect` or `assert`.
 * A request over 64 KB, or one more while 20 `call` and `api` requests wait, is refused as
 * PaperStack's page refuses it. A tab gets a section's props; a settings section (`point:
 * 'settings'`) gets no `document`, and its call of a document call (known from `env` or
 * `manifest`) is refused as PaperStack's settings page refuses it, `not_allowed`, never sent.
 *
 * @example
 * ```ts
 * const props = sectionProps({ env: ps, role: 'viewer', document });
 * const settings = sectionProps({ env: ps, point: 'settings' });
 * ```
 */
export function sectionProps(options: SettingsSectionPropsOptions): TestSettingsSectionProps;
export function sectionProps(options?: SectionPropsOptions): TestSectionProps;
export function sectionProps(
  options: SectionPropsOptions | SettingsSectionPropsOptions = {},
): TestSectionProps | TestSettingsSectionProps {
  const onSettingsPage = options.point === 'settings';
  if (onSettingsPage && 'document' in options) {
    throw new Error('A settings section is drawn on no document: leave out `document`.');
  }
  const role = options.role ?? (onSettingsPage ? 'admin' : 'member');
  const answers = options.calls ?? {};
  const cannot = new Set(options.cannot);
  const side = options.env && screenSideOf(options.env);
  if (options.env && !side)
    throw new Error('`env` is a test environment, from createTestEnvironment().');
  const known = knownCalls(side, options.manifest);
  const looking = side && personIn(side, role, options.person);
  const document = ('document' in options ? options.document : undefined) ?? {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Invoice',
    extension: 'pdf',
    folderId: null,
    tagIds: [],
  };
  const calls: CallMade[] = [];
  const toasts: string[] = [];
  const copies: string[] = [];
  const recorded = { calls, toasts, copies, refreshes: 0 };
  const bridge = new Bridge();
  setSectionUnderTest({
    toast: (message) => toasts.push(message),
    copy: (text) => copies.push(text),
  });

  const answerOf = async (name: string, input: JsonValue): Promise<CallOutcome> => {
    if (onSettingsPage && known && !known.onSettings(name)) {
      return {
        ok: false,
        code: 'not_allowed',
        message: `Only ${known.displayName}’s settings calls run here.`,
      };
    }
    const set = Object.hasOwn(answers, name) ? answers[name] : undefined;
    if (set !== undefined) {
      return 'answer' in set
        ? { ok: true, answer: structuredClone(set.answer) }
        : { ok: false, ...set.failure };
    }
    if (!side || !looking) throw new Error(`The test set no answer for the call "${name}".`);
    try {
      // A settings section's call is sent on no document, as PaperStack's settings page sends it.
      const on = side.onSettings(name) ? {} : { documentId: document.id };
      const answer = await side.call(looking, name, { ...on, input });
      return { ok: true, answer };
    } catch (error) {
      if (error instanceof PaperStackError)
        return { ok: false, code: error.code, message: error.detail };
      throw error;
    }
  };

  const api =
    side && looking
      ? new PaperStack({
          url: address,
          token: 'screen-token',
          fetch: async (request) => {
            const bytes = (await request.clone().arrayBuffer()).byteLength;
            return bridge.send(bytes, () => side.fetchOf(looking)(request));
          },
        })
      : noApi;

  const props: TestSectionProps = {
    document,
    person: looking
      ? {
          id: looking.user.id,
          name: looking.user.name,
          role,
          language: options.person?.language ?? 'en',
        }
      : {
          id: options.person?.id ?? '00000000-0000-4000-8000-000000000002',
          name: options.person?.name ?? 'Omar Ali',
          role,
          language: options.person?.language ?? 'en',
        },
    can: (action) => roleHolds(role, action) && !cannot.has(action),
    call: async (name, input) => {
      const refusedHere = onSettingsPage && known !== undefined && !known.onSettings(name);
      if (!Object.hasOwn(answers, name) && !side && !refusedHere) {
        throw new Error(`The test set no answer for the call "${name}".`);
      }
      try {
        return await bridge.send(jsonBytes(input ?? null), () => {
          // Copied as the api would have received it, so later changes to the input don't show.
          calls.push({ name, input: structuredClone(input) });
          return answerOf(name, input);
        });
      } catch (error) {
        if (error instanceof BridgeRefusal)
          return { ok: false, code: error.code, message: error.message };
        throw error;
      }
    },
    refresh: () => {
      recorded.refreshes += 1;
    },
    plugin:
      options.plugin ??
      side?.plugin ??
      (options.manifest === undefined
        ? { name: 'my-plugin', version: '1.0.0' }
        : pluginFrom(manifestOf(options.manifest))),
    api,
    recorded,
  };
  if (!onSettingsPage) return props;
  // A settings section is about no one document.
  const settingsProps: Record<string, unknown> = { ...props };
  delete settingsProps.document;
  return settingsProps as unknown as TestSettingsSectionProps;
}

/** The plugin's name and version, from its read manifest. */
const pluginFrom = ({ name, version }: { name: string; version: string }) => ({ name, version });
