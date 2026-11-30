// Plugin calls in the test environment (ADR 0086): a person asks for one of the plugin's calls on
// a document (or, for a settings call, on none: ADR 0109), and the api's own checks run before the
// plugin's code, in the real api's order: the call's input, the plugin is on and its required
// settings filled, its manifest lists the call, a document is sent exactly for a document call,
// the person's role holds the call's action, and, for a document call, the person reaches the
// document at the call's level while plugins can see it. Then the plugin's code runs with the person's facts and answers
// plain JSON, or fails as the real api answers a failed call. Every refusal is the real api's
// `PaperStackError`. The time limit is kept simple: a call runs as long as its code does.
import { PaperStackError, type Problem } from '@octabyte-io/paperstack-api-client';
import { type FactLine, factLinesOf } from '@paperstack/document-rules';
import { notPlainAt, pluginCallLimits } from '@paperstack/limits';

import { callLevels, type PluginCall } from '../manifest/plugin-calls.js';
import type {
  CallFacts,
  DocumentCallFacts,
  JsonValue,
  Plugin,
  SettingsCallFacts,
} from '../plugin.js';
import { roleHolds } from '../roles.js';
import { Refusal, validationFailed } from './in-memory/refusal.js';
import { documentNotFound, seenDocument } from './in-memory/seen.js';
import { reaches, sightOf } from './in-memory/sight.js';
import type { Person } from './in-memory/world.js';
import type { PluginUnderTest } from './plugin-under-test.js';

/**
 * What a test hands {@link PluginCalls.run}: the document (left out for a settings call), the
 * screen's input.
 */
export interface CallRequest {
  readonly documentId?: string;
  readonly input?: JsonValue;
}

/** What a call answered, with the fact lines naming it judged from that answer. */
export interface CallAnswer {
  readonly answer: JsonValue;
  readonly facts?: Readonly<Record<string, FactLine>>;
}

/** Where a call runs: on a document for a document call, on none for a settings call. */
type CallPlace =
  Pick<DocumentCallFacts, 'where' | 'documentId'> | Pick<SettingsCallFacts, 'where' | 'documentId'>;

/**
 * Where `call` runs, given the `documentId` sent, as the api judges it: `400 validation_failed`
 * for a document call sent no document and a settings call sent one (ADR 0109).
 */
function onWhat(call: PluginCall, documentId: string | undefined): CallPlace {
  if (call.where === 'settings') {
    if (documentId === undefined) return { where: 'settings', documentId: null };
    const message = `${call.label} runs from the settings page, on no document.`;
    throw validationFailed([{ field: 'documentId', message }]);
  }
  if (documentId !== undefined) return { where: 'document', documentId };
  const message = `${call.label} runs on a document: send its id.`;
  throw validationFailed([{ field: 'documentId', message }]);
}

/** Whether `error` is the SDK's `GiveUp`, told by its mark as PaperStack tells it. */
const isGiveUp = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as Record<symbol, unknown>)[Symbol.for('paperstack.give-up')] === true;

/** The bytes `text` takes as UTF-8. */
const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

/**
 * A refusal as the real api-client throws it; a failed call's carries what the plugin threw as
 * its `cause`, as the worker's log would show it.
 */
function asError(refusal: Refusal): PaperStackError {
  const problem = refusal.problem as unknown as Problem;
  const error = new PaperStackError(problem, new Headers(refusal.headers));
  if (refusal.cause !== undefined) error.cause = refusal.cause;
  return error;
}

/** The plugin under test's calls, as the api runs them for a person. */
export class PluginCalls {
  /** How many of the plugin's calls are running now. */
  #running = 0;

  constructor(private readonly underTest: PluginUnderTest) {}

  /**
   * Runs call `key` for `person` on `request.documentId` (on none for a settings call), and answers what the plugin answered;
   * rejects with the real api's `PaperStackError` when the api refuses or the call fails.
   */
  async run(person: Person, key: string, request: CallRequest): Promise<JsonValue> {
    return (await this.answered(person, key, request)).answer;
  }

  /**
   * Runs call `key` as {@link run} does, and answers its answer with the fact lines of the
   * manifest that name the call, each judged from it as the api judges it (none when no line
   * names the call).
   */
  async answered(person: Person, key: string, request: CallRequest): Promise<CallAnswer> {
    const answer = await this.#run(person, key, request);
    const facts = factLinesOf(this.underTest.manifest.ui?.facts ?? [], key, answer);
    return facts === undefined ? { answer } : { answer, facts };
  }

  /**
   * The fact lines of the manifest on `documentId`, as the document panel asks them for `person`:
   * each line's text, or null when hidden, every call the lines name run once. Rejects with the
   * real api's `PaperStackError` when a call is refused or fails, and with an Error naming each
   * line PaperStack would show as "couldn't answer", and why, when the answer doesn't fit it.
   */
  async facts(person: Person, documentId: string): Promise<Record<string, string | null>> {
    const { facts: lines = [] } = this.underTest.manifest.ui ?? {};
    const shown: Record<string, string | null> = {};
    const refused: string[] = [];
    for (const call of [...new Set(lines.map((line) => line.call))]) {
      const { facts = {} } = await this.answered(person, call, { documentId });
      for (const line of lines.filter((each) => each.call === call)) {
        const judged = facts[line.key];
        if (judged === undefined) continue;
        if ('failed' in judged) refused.push(`"${line.label}" (${line.key}): ${judged.why}`);
        else shown[line.key] = judged.value;
      }
    }
    if (refused.length > 0) {
      const lines = refused.join('; ');
      throw new Error(
        `PaperStack shows these fact lines of ${this.underTest.manifest.displayName} as “couldn’t answer”: ${lines}`,
      );
    }
    return shown;
  }

  async #run(person: Person, key: string, request: CallRequest): Promise<JsonValue> {
    try {
      const { call, on, input } = this.#checked(person, key, request);
      if (this.#running >= pluginCallLimits.mostAtOnce) throw this.#tooMany();
      this.#running += 1;
      try {
        return await this.#answerOf(call, {
          ...on,
          input,
          person: { id: person.user.id, name: person.user.name, role: person.role },
        });
      } finally {
        this.#running -= 1;
      }
    } catch (error) {
      throw error instanceof Refusal ? asError(error) : error;
    }
  }

  /** The call and its input as the api took it in, once every check before the plugin passed. */
  #checked(person: Person, key: string, { documentId, input }: CallRequest) {
    const sent = this.#takenIn(documentId, input);
    const { manifest, world } = this.underTest;
    const { displayName } = manifest;
    if (this.underTest.state === 'off') {
      throw new Refusal('plugin_off', `${displayName} is off. Turn it on to use it.`);
    }
    const needs = this.underTest.settingsNeeded;
    if (needs !== undefined) {
      throw new Refusal('plugin_needs_settings', needs, {
        settings: this.underTest.missingSettings,
      });
    }
    const call = manifest.calls?.find((each) => each.key === key);
    if (!call) throw new Refusal('plugin_call_not_found', `${displayName} has no call ${key}.`);
    const on = onWhat(call, documentId);
    if (!roleHolds(person.role, call.needs)) {
      throw new Refusal('not_allowed', "Your role doesn't allow this.");
    }
    if (on.where === 'settings') return { call, on, input: sent };
    const sight = sightOf(world, { kind: 'person', ...person });
    const document = seenDocument(world, sight, on.documentId);
    const level = document && sight.levelOn(document);
    if (!document || level === undefined || !reaches(level, callLevels[call.kind])) {
      throw documentNotFound();
    }
    if (sightOf(world, this.underTest.caller).levelOn(document) === undefined) {
      throw documentNotFound();
    }
    return { call, on, input: sent };
  }

  /**
   * The input as the browser sends it, as JSON text, and as the api checks it: `400
   * validation_failed` for a document id sent that isn't text or an input over the size limit.
   */
  #takenIn(documentId: unknown, input: JsonValue | undefined): JsonValue {
    if (documentId !== undefined && typeof documentId !== 'string') {
      throw validationFailed([{ field: 'documentId', message: 'Must be a string.' }]);
    }
    const text = JSON.stringify(input ?? null);
    if (bytesOf(text) > pluginCallLimits.mostInputBytes) {
      const most = String(pluginCallLimits.mostInputBytes / 1024);
      throw validationFailed([{ field: 'input', message: `Must be at most ${most} KB as JSON.` }]);
    }
    return JSON.parse(text) as JsonValue;
  }

  /** `429 plugin_too_many_calls`, as the api answers past the calls one plugin may run at once. */
  #tooMany(): Refusal {
    const most = String(pluginCallLimits.mostAtOnce);
    const { displayName } = this.underTest.manifest;
    return new Refusal(
      'plugin_too_many_calls',
      `${displayName} is busy with ${most} calls already, try again shortly.`,
    );
  }

  /**
   * Runs `call`'s code with `facts`, and answers its answer as the api sends it on; `502
   * plugin_call_failed` when it has no code, throws (with its message when it gave up), or
   * answers more than the answer limit or something other than plain JSON.
   */
  async #answerOf(call: PluginCall, facts: CallFacts): Promise<JsonValue> {
    const { plugin, manifest } = this.underTest;
    const failedWith = (cause: unknown) => {
      const refusal = new Refusal(
        'plugin_call_failed',
        `${call.label} of ${manifest.displayName} failed.`,
      );
      refusal.cause = cause;
      return refusal;
    };
    const code = (plugin as Plugin).calls?.[call.key];
    if (typeof code !== 'function') {
      throw failedWith(new Error('The plugin has no code for this call.'));
    }
    let answer: unknown;
    try {
      answer = await code(facts, this.underTest.handlerContext());
    } catch (error) {
      if (!isGiveUp(error)) throw failedWith(error);
      const reason = error instanceof Error ? error.message : String(error);
      throw new Refusal('plugin_call_failed', reason);
    }
    const plain = answer ?? null;
    const where = notPlainAt(plain, 'answer');
    if (where !== undefined) {
      const why = `The call’s answer must be plain JSON (text, numbers, true or false, null, lists and plain objects); ${where} isn’t.`;
      throw failedWith(new Error(why));
    }
    const text = JSON.stringify(plain);
    const { mostAnswerBytes } = pluginCallLimits;
    if (bytesOf(text) > mostAnswerBytes) {
      const why = `The call’s answer is over ${String(mostAnswerBytes / 1024)} KB.`;
      throw failedWith(new Error(why));
    }
    return JSON.parse(text) as JsonValue;
  }
}
