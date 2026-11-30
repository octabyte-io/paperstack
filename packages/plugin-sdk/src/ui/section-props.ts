import type { PaperStack } from '@octabyte-io/paperstack-api-client';

import type { JsonValue } from '../plugin.js';
import type { Action, Role } from '../roles.js';

/** A read-only snapshot of the document the page shows. */
export interface SectionDocument {
  readonly id: string;
  /** Its title, the name people see for it (without the file's extension). */
  readonly title: string;
  /** Its file's extension in small letters, such as `pdf`, or `''` when the file name has none. */
  readonly extension: string;
  /** The folder it is in, or `null` at the top of the library. */
  readonly folderId: string | null;
  readonly tagIds: readonly string[];
}

/** The person looking at the page: the same facts a plugin call gets, plus the page's language. */
export interface SectionPerson {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  /** The language the page is read in, such as `de-DE`, for showing numbers and text in it. */
  readonly language: string;
}

/** A plugin call's answer, as `call()` gives it back. */
export interface CallAnswered {
  readonly ok: true;
  readonly answer: JsonValue;
}

/**
 * A plugin call that didn't answer: the api's error code (such as `not_allowed`,
 * `document_not_found`, `plugin_unavailable`, `plugin_call_timed_out` or `plugin_call_failed`) and
 * its readable message, which for `plugin_call_failed` is the plugin's own when it gave one; or a
 * {@link BridgeFailureCode} when PaperStack's page refused to send it, gave it no answer within 30
 * seconds or failed it as the plugin was turned off.
 */
export interface CallFailed {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/**
 * Why PaperStack's page gave a screen's request no answer from the api: over 64 KB
 * (`request_too_large`) or 20 `call` and `api` requests waiting already (`too_busy`), both refused
 * before sending; or, in a sandboxed section, no answer within 30 seconds (`timed_out`), or the
 * plugin turned off while it waited, failing it at once (`turned_off`). A refused `call()`
 * answers it as its `code`; a refused `api` request throws the api-client's
 * `PaperStackConnectionError`, whose `cause` carries it as its `code`.
 */
export type BridgeFailureCode = 'request_too_large' | 'too_busy' | 'timed_out' | 'turned_off';

/** What `call()` gives back: the answer, or why there is none. */
export type CallOutcome = CallAnswered | CallFailed;

/**
 * What a plugin section is given. Within a major version a prop is only ever added, never renamed
 * or removed.
 */
export interface SectionProps {
  readonly document: SectionDocument;
  readonly person: SectionPerson;
  /** Whether the person's role holds `action`. */
  readonly can: (action: Action) => boolean;
  /** Runs one of this plugin's calls on the document, as the person looking. */
  readonly call: (name: string, input: JsonValue) => Promise<CallOutcome>;
  /**
   * The same typed api-client a plugin's server code gets (`ctx.api`), but as the person looking:
   * every request goes through PaperStack's page with the person's sign-in, never a token, and is
   * allowed never more than the person and never more than the plugin's scopes and sight. A
   * refusal throws `PaperStackError` with the api's code; `plugin_not_enabled` means the plugin
   * was turned off. A request PaperStack's page refused throws `PaperStackConnectionError` with a
   * {@link BridgeFailureCode} as its `cause`'s `code`.
   */
  readonly api: PaperStack;
  /** Reads the document page again, such as after a call changed the document. */
  readonly refresh: () => void;
  /** The plugin's own name and version. */
  readonly plugin: { readonly name: string; readonly version: string };
}

/**
 * What a plugin's settings section is given: a section's props with no `document`, as the page is
 * about no one document. Its `call` runs only the plugin's settings calls.
 */
export type SettingsSectionProps = Omit<SectionProps, 'document'>;
