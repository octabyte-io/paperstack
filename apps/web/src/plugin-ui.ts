import { callLevels } from '@octabyte-io/paperstack-plugin-sdk/core';
import { Problem, serverTroubleText } from '@/form-problem';
import type { Document } from '@/document-list';
import type { components } from '@/lib/api/schema.gen';
import { reaches } from '@/levels';
import type { PersonLooking } from '@/signed-in';

// What plugins add to the document page (ADR 0101, ADR 0111): the api lists, per plugin, the
// entries the person's role lets through (`plugin-ui`); the rules per document are worked out
// here, and what a click on one comes to.

/** One plugin's entries on the document page, as `plugin-ui` lists them. */
export type PluginUI = components['schemas']['PluginUI'];

/** A toolbar button or actions-menu item, drawn by the app from the manifest. */
export type PluginButton = components['schemas']['PluginUIButton'];

/** The extension points where the app draws buttons: the details panel's, and the row menu. */
export type ButtonPoint = 'toolbar' | 'actions' | 'rowMenu';

/** A button of a plugin, shown on one document. */
export interface ButtonOn {
  plugin: PluginUI;
  button: PluginButton;
}

/** Whether `document` shows plugin entries at all: none in the trash, or where plugins can't see. */
const showsEntries = (document: Document, inTrash: boolean) => !inTrash && document.pluginsCanSee;

/**
 * The buttons of `plugins` at `point` that `document` shows, in their order: none on a document
 * in the trash (`inTrash`) or one plugins can't see, and each only where the person's level on
 * the document is View for a read call or Edit for a change call.
 */
export function pointEntries(
  plugins: readonly PluginUI[],
  document: Document,
  point: ButtonPoint,
  inTrash: boolean,
): ButtonOn[] {
  if (!showsEntries(document, inTrash)) return [];
  return plugins.flatMap((plugin) =>
    plugin[point]
      .filter((button) => reaches(document.level, callLevels[button.kind]))
      .map((button) => ({ plugin, button })),
  );
}

/** Plugins in the order of every point: A–Z by shown name, the fixed name breaking ties. */
export function byShownName(a: PluginUI, b: PluginUI): number {
  return (
    a.displayName.localeCompare(b.displayName) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

/** One plugin's items in a document's row menu, shown under its name. */
export interface RowMenuGroupOn {
  plugin: PluginUI;
  entries: ButtonOn[];
}

/**
 * The row-menu items of `plugins` that `document` shows, each plugin's under its own heading:
 * plugins A–Z by shown name (fixed name breaking ties), each plugin's items in manifest order, by
 * the same rules as the details panel's buttons. Plugins with no item it shows are left out.
 */
export function rowMenuEntries(plugins: readonly PluginUI[], document: Document): RowMenuGroupOn[] {
  return [...plugins]
    .sort(byShownName)
    .map((plugin) => ({ plugin, entries: pointEntries([plugin], document, 'rowMenu', false) }))
    .filter(({ entries }) => entries.length > 0);
}

/** A plugin section: a component of the plugin's UI file, drawn under its title. */
type PluginSection = components['schemas']['PluginUISection'];

/** A section of a plugin, shown on one document. */
export interface SectionOn {
  plugin: PluginUI;
  section: PluginSection;
}

/**
 * The sections of `plugins` that `document` shows, in their order, by the same rules as buttons:
 * none in the trash or where plugins can't see it, and each from View, as a section only reads,
 * whether it draws natively or in a frame.
 */
export function sectionEntries(
  plugins: readonly PluginUI[],
  document: Document,
  inTrash: boolean,
): SectionOn[] {
  return sectionsAt(plugins, 'sections', document, inTrash);
}

/** The sections of `plugins` at `point` that `document` shows, by the rules of sections. */
function sectionsAt(
  plugins: readonly PluginUI[],
  point: 'sections' | 'tabs',
  document: Document,
  inTrash: boolean,
): SectionOn[] {
  if (!showsEntries(document, inTrash)) return [];
  return plugins.flatMap((plugin) =>
    plugin[point]
      .filter((section) => reaches(document.level, callLevels[section.kind]))
      .map((section) => ({ plugin, section })),
  );
}

/**
 * The plugin tabs `document` shows, after Details and Versions (ADR 0107, ADR 0111): plugins A–Z
 * by shown name (the fixed name breaking ties), each in its manifest order; none in the trash or
 * where plugins can't see it, and each from View, as a tab only reads.
 */
export function tabEntries(
  plugins: readonly PluginUI[],
  document: Document,
  inTrash: boolean,
): SectionOn[] {
  return sectionsAt([...plugins].sort(byShownName), 'tabs', document, inTrash);
}

/** How long a plugin tab's shown title may be; the manifest allows longer ones. */
const tabTitleMost = 20;

/** A plugin tab's title as its tab shows it: cut to at most 20 characters with "…". */
export const shownTabTitle = (title: string) =>
  title.length <= tabTitleMost ? title : `${title.slice(0, tabTitleMost - 1).trimEnd()}…`;

/** A plugin fact line: drawn by the app in the Facts card from one read call's answer. */
type PluginFact = components['schemas']['PluginUIFact'];

/** A fact line of a plugin, shown on one document. */
export interface FactOn {
  plugin: PluginUI;
  fact: PluginFact;
}

/**
 * The plugin fact lines `document` shows, at the end of its Facts card (ADR 0107, ADR 0111):
 * plugins A–Z by shown name (the fixed name breaking ties), each in its manifest order; none in
 * the trash or where plugins can't see it, and each from View, as a fact line only reads.
 */
export function factEntries(
  plugins: readonly PluginUI[],
  document: Document,
  inTrash: boolean,
): FactOn[] {
  if (!showsEntries(document, inTrash)) return [];
  return [...plugins]
    .sort(byShownName)
    .flatMap((plugin) =>
      plugin.facts
        .filter((fact) => reaches(document.level, callLevels[fact.kind]))
        .map((fact) => ({ plugin, fact })),
    );
}

/** The fact lines one call answered, by line key, each judged by the api on its own. */
type AnsweredLines = NonNullable<components['schemas']['PluginCallAnswer']['facts']>;

/** What a call asked for fact lines came to: its lines, a failure, or its plugin turned off. */
export type FactsAnswer =
  { kind: 'answered'; lines: AnsweredLines } | { kind: 'failed' } | { kind: 'off' };

/**
 * What a fact call that the api answered with `status` and `body` (status 0 when it didn't
 * answer) came to: a failed or timed-out call fails each of its lines; a `409` meaning the plugin
 * no longer runs takes its lines off.
 */
export function factsAnswer(status: number, body: unknown): FactsAnswer {
  if (saysNotRunning(status, body)) return { kind: 'off' };
  const lines = (body as { facts?: AnsweredLines } | null | undefined)?.facts;
  return status === 200 && lines ? { kind: 'answered', lines } : { kind: 'failed' };
}

/** What a fact line shows: "…" while waiting, nothing, its text, or "—" when it couldn't answer. */
export type FactShown =
  { kind: 'waiting' } | { kind: 'hidden' } | { kind: 'text'; text: string } | { kind: 'failed' };

/** What fact line `key` shows, given its call's `answer` (none yet while it waits). */
export function factShown(answer: FactsAnswer | undefined, key: string): FactShown {
  if (answer === undefined) return { kind: 'waiting' };
  if (answer.kind !== 'answered') return { kind: 'failed' };
  const line = Object.hasOwn(answer.lines, key) ? answer.lines[key] : undefined;
  if (line === undefined || 'failed' in line) return { kind: 'failed' };
  return line.value === null ? { kind: 'hidden' } : { kind: 'text', text: line.value };
}

/** The read-only snapshot of a document a plugin section is given (the SDK's `SectionDocument`). */
export interface SectionDocument {
  readonly id: string;
  readonly title: string;
  readonly extension: string;
  readonly folderId: string | null;
  readonly tagIds: readonly string[];
}

/** What a plugin section is told of `document`, with its file name's extension. */
export function sectionDocument(document: Document): SectionDocument {
  const dot = document.fileName.lastIndexOf('.');
  return {
    id: document.id,
    title: document.title,
    extension: dot > 0 ? document.fileName.slice(dot + 1).toLowerCase() : '',
    folderId: document.folder?.id ?? null,
    tagIds: document.tags.map(({ id }) => id),
  };
}

/** The person looking, as a plugin section is told of them (the SDK's `SectionPerson`). */
export interface SectionPerson {
  readonly id: string;
  readonly name: string;
  readonly role: PersonLooking['role'];
  /** The language the page is read in, such as `de-DE`: the browser's. */
  readonly language: string;
}

/** What a plugin section is told of `person`: who, their role and the page's language. */
export function sectionPerson({ id, name, role }: PersonLooking): SectionPerson {
  return { id, name, role, language: navigator.language };
}

/** What a section's `call()` gives back (the SDK's `CallOutcome`): the answer, or why not. */
export type SectionCallOutcome =
  | { readonly ok: true; readonly answer: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * What a section's call of `plugin` that the api answered with `status` and `body` (status 0 when
 * it didn't answer) gives back: the answer, or the api's code with the words a toast would show.
 */
export function sectionCallOutcome(
  plugin: Pick<PluginUI, 'displayName'>,
  status: number,
  body: unknown,
): SectionCallOutcome {
  if (status === 200) return { ok: true, answer: (body as { answer?: unknown }).answer ?? null };
  const code = Problem.safeParse(body).data?.code ?? 'plugin_unavailable';
  return { ok: false, code, message: callOutcome(plugin, status, body).text };
}

/** What a click on a plugin button came to, to show as a toast. */
export type CallOutcome =
  | { kind: 'answered'; text: string }
  | { kind: 'failed'; text: string }
  /** The plugin was turned off meanwhile: its entries leave the page. */
  | { kind: 'off'; text: string };

/** The toast's words for the plugin's answer: its `message`, or the answer itself when text. */
function answerText(body: unknown): string {
  const answer = (body as { answer?: unknown } | undefined)?.answer;
  if (typeof answer === 'string' && answer !== '') return answer;
  const message = (answer as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message !== '' ? message : 'Done';
}

/**
 * The `409` codes meaning the plugin no longer runs at all (turned off, held off, removed), so its
 * entries leave the page. Other `409`s (a setting to fill in, a plugin it needs) keep them.
 */
const notRunningCodes: ReadonlySet<string> = new Set([
  'plugin_off',
  'plugin_held_off',
  'plugin_not_installed',
]);

/** Whether an answer with `status` and `body` says the plugin no longer runs at all. */
function saysNotRunning(status: number, body: unknown): boolean {
  const code = Problem.safeParse(body).data?.code;
  return status === 409 && code !== undefined && notRunningCodes.has(code);
}

/**
 * What a call of `plugin` that the api answered with `status` and `body` (status 0 when it didn't
 * answer) comes to: on a `409` that isn't one of `notRunningCodes`, the api's own words.
 */
export function callOutcome(
  plugin: Pick<PluginUI, 'displayName'>,
  status: number,
  body: unknown,
): CallOutcome {
  const { displayName } = plugin;
  if (status === 200) return { kind: 'answered', text: answerText(body) };
  if (saysNotRunning(status, body)) return { kind: 'off', text: `${displayName} was turned off` };
  if (status === 503)
    return { kind: 'failed', text: `${displayName} can’t answer right now, try again` };
  if (status === 504)
    return { kind: 'failed', text: `${displayName} took too long to answer. Try again later.` };
  return { kind: 'failed', text: Problem.safeParse(body).data?.detail ?? serverTroubleText };
}
