// The event comparison of `pnpm check` and `pnpm breaking-changes`: our own checker for the ADRs on released
// event shapes never breaking and on every sent event version being kept until 2.0. It compares the event
// catalogue file of the last `v*` release with this release's, name and version by name and version, judging
// each JSON Schema as a reader of the event sees it:
//
// - A break fails: a removed or renamed field, a field whose type changed, a field that was always there
//   becoming optional or possibly empty (null), a removed list value, a version gone from the catalogue, or an
//   event no longer sent. A shape break, or shapes leaving the catalogue (they stay, marked no longer sent), is
//   never excused. Whether the allowed-breaks file excuses an event no longer sent depends on the versions:
//   Within one major: a version that was sent becoming no longer sent fails, and no line excuses it.
//   Marking it "replaced by version N" or deprecated is fine: it is still sent. In a release that raises the
//   major (2.0.0 after 1.x), or while the compared release's major is 0, an event name no longer sent at all
//   passes with a line like "Event document.trashed is no longer sent. Reason: …".
// - A new field, a new event name or a new version beside an old one passes; a new list value passes with a
//   printed warning, as readers are told to ignore list values they don't know yet.
// - An entry marked experimental in the last release is skipped: it may change in any minor.
//
// Changing what a field means cannot be seen here; review catches it.
import {
  allowedBreaksFile,
  type ComparisonInput,
  judgeAllowedBreaks,
  realBreaksExcusable,
} from './allowed-breaks.ts';
import { type Findings, noFindings } from './findings.ts';
import { isSchema, type Schema, shown, valuesOf } from './json-schema.ts';
import { eventCataloguePath, releasedFileKept } from './repo.ts';
import type { Version } from './version.ts';

// Its own types for the catalogue file, as the scripts never import the api's code.
interface CatalogueEvent {
  name: string;
  version: number;
  noLongerSent: boolean;
  experimental?: boolean;
  schema: Schema;
}

interface Catalogue {
  $defs?: Record<string, Schema>;
  events: CatalogueEvent[];
}

const promise = 'Events';

const lineOwned = /^Event (\S+) is no longer sent\b/i;

const shapeTodo = `A released event shape never breaks, and no line in ${allowedBreaksFile} excuses it: undo the change, or write it as a new version next to the old one (see the ADR on released event shapes).`;

/** The JSON kind of a listed value, as JSON Schema names types. */
function kindOfValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

/** A schema split into one alternative per type (`anyOf`, or a list of types). */
function alternatives(schema: Schema): Schema[] {
  if (Array.isArray(schema.anyOf)) return schema.anyOf.filter(isSchema).flatMap(alternatives);
  if (Array.isArray(schema.type)) return schema.type.map((type: unknown) => ({ ...schema, type }));
  return [schema];
}

function kindOf(schema: Schema): string {
  if (typeof schema.type === 'string') return schema.type;
  const [first] = valuesOf(schema) ?? [];
  return first === undefined ? 'any' : kindOfValue(first);
}

/** `schema`'s alternatives by kind; the first alternative of each kind stands for it. */
function byKind(schema: Schema): Map<string, Schema> {
  const kinds = new Map<string, Schema>();
  for (const alternative of alternatives(schema)) {
    const kind = kindOf(alternative);
    if (!kinds.has(kind)) kinds.set(kind, alternative);
  }
  return kinds;
}

const typeWords = (kinds: Map<string, Schema>) =>
  [...kinds.keys()].filter((kind) => kind !== 'null').join(' or ');

/** Compares a released schema with this release's, as a reader at `path` sees it. */
class ShapeComparison {
  private readonly where: string;
  private readonly findings: Findings;

  constructor(where: string, findings: Findings) {
    this.where = where;
    this.findings = findings;
  }

  private break(change: string): void {
    this.findings.breaks.push({ promise, place: this.where, change, todo: shapeTodo });
  }

  private warn(message: string): void {
    this.findings.warnings.push(`${promise}: ${this.where}: ${message}`);
  }

  compare(released: Schema, current: Schema, path: string): void {
    const field = `\`${path}\``;
    if (typeof released.$ref === 'string' && released.$ref !== current.$ref)
      this.break(`${path === '' ? 'the event' : field} no longer refers to ${released.$ref}`);
    const currentAllOf = Array.isArray(current.allOf) ? current.allOf : [];
    (Array.isArray(released.allOf) ? released.allOf : []).forEach((part: unknown, index) => {
      const now: unknown = currentAllOf[index];
      if (isSchema(part) && isSchema(now)) this.compare(part, now, path);
      else if (isSchema(part))
        this.break(`${path === '' ? 'the event' : field} lost a shared part`);
    });

    const before = byKind(released);
    const after = byKind(current);
    if (path !== '' && !before.has('null') && after.has('null'))
      this.break(`the field ${field} may now be empty (null)`);
    const widened = [...after.keys()].some((kind) => kind !== 'null' && !before.has(kind));
    if (!before.has('any') && widened)
      this.break(`changed the type of ${field} from ${typeWords(before)} to ${typeWords(after)}`);
    for (const [kind, was] of before) {
      const now = after.get(kind);
      if (kind !== 'null' && now !== undefined) this.compareSameKind(was, now, path, kind);
    }
  }

  private compareSameKind(released: Schema, current: Schema, path: string, kind: string): void {
    const field = `\`${path}\``;
    if (typeof released.format === 'string' && released.format !== current.format) {
      const now = typeof current.format === 'string' ? ` (${current.format})` : '';
      this.break(`changed the type of ${field} from ${kind} (${released.format}) to ${kind}${now}`);
    }

    const valuesBefore = valuesOf(released);
    const valuesAfter = valuesOf(current);
    if (valuesBefore !== undefined && valuesAfter === undefined)
      this.warn(`${field} now takes any ${kind}, not only its listed values`);
    if (valuesBefore !== undefined && valuesAfter !== undefined) {
      const key = (value: unknown) => JSON.stringify(value);
      const before = new Set(valuesBefore.map(key));
      const after = new Set(valuesAfter.map(key));
      for (const value of valuesBefore.filter((value) => !after.has(key(value))))
        this.break(`removed the list value ${shown(value)} from ${field}`);
      for (const value of valuesAfter.filter((value) => !before.has(key(value))))
        this.warn(
          `new list value ${shown(value)} in ${field} (readers must ignore list values they don't know yet)`,
        );
    }

    const propertiesAfter = isSchema(current.properties) ? current.properties : {};
    const requiredBefore = new Set(Array.isArray(released.required) ? released.required : []);
    const requiredAfter = new Set(Array.isArray(current.required) ? current.required : []);
    for (const [name, was] of Object.entries(
      isSchema(released.properties) ? released.properties : {},
    )) {
      const inner = path === '' ? name : `${path}.${name}`;
      const now = propertiesAfter[name];
      if (!isSchema(now)) {
        this.break(`removed or renamed the field \`${inner}\``);
        continue;
      }
      if (requiredBefore.has(name) && !requiredAfter.has(name))
        this.break(`the field \`${inner}\` may now be missing`);
      if (isSchema(was)) this.compare(was, now, inner);
    }

    if (isSchema(released.items) && isSchema(current.items))
      this.compare(released.items, current.items, `${path}[]`);
  }
}

/** A shape that left the catalogue: stored events still have it, so it is a break. */
const goneFromCatalogue = (place: string) => ({
  promise,
  place,
  change: 'gone from the catalogue',
  todo: shapeTodo,
});

/** An event name, or one version of it (`place`), that was sent and no longer is. */
const noLongerSent = (place: string, name: string) => ({
  promise,
  place,
  change: 'no longer sent',
  todo: `Keep sending ${place}. Every version that was sent is sent until 2.0 and no line excuses stopping it: mark an old version "replaced by version N" or deprecated instead, as it is still sent. Only a release that raises the major may drop ${name}, with "Event ${name} is no longer sent. Reason: <why>." in ${allowedBreaksFile}.`,
});

/**
 * Every break, warning and note between the `released` event catalogue file's text and this release's
 * (`current`), with the lines of the allowed-breaks file's text the major-number rule accepts for `versions`.
 */
export function compareEventCatalogues(input: ComparisonInput): Findings {
  const released = JSON.parse(input.released) as Catalogue;
  const current = JSON.parse(input.current) as Catalogue;
  const { compared, current: currentVersion } = input.versions;
  // Every sent version is sent until 2.0 (ADR 0156): within one major nothing excuses stopping one.
  const sentVersionsKept = !realBreaksExcusable(input.versions);
  const lines = judgeAllowedBreaks(input.allowedBreaks, input.versions, promise, (line) =>
    lineOwned.test(line),
  );
  const findings = noFindings();
  findings.breaks.push(...lines.refused);
  if (sentVersionsKept)
    findings.breaks.push(
      ...lines.accepted.map(({ number, text }) => ({
        promise,
        place: `${allowedBreaksFile} line ${String(number)}`,
        change: `"${text}" excuses an event no longer sent, but this release (${currentVersion.text}) keeps the major of v${compared.text}, the release it is compared with`,
        todo: `Nothing excuses an event no longer sent until the next major: remove the line from ${allowedBreaksFile} and keep sending the event.`,
      })),
    );
  const allowed = new Set(
    sentVersionsKept ? [] : lines.accepted.flatMap(({ text }) => lineOwned.exec(text)?.[1] ?? []),
  );

  for (const [name, was] of Object.entries(released.$defs ?? {})) {
    const where =
      name === 'EventEnvelope'
        ? 'the envelope every event shares'
        : `the shared definition ${name}`;
    const now = current.$defs?.[name];
    if (now === undefined) findings.breaks.push(goneFromCatalogue(where));
    else new ShapeComparison(where, findings).compare(was, now, '');
  }

  // An experimental entry may change in any minor, so its changes are never judged.
  const judged = released.events.filter((event) => event.experimental !== true);
  for (const name of new Set(judged.map((event) => event.name))) {
    const before = judged.filter((event) => event.name === name);
    const after = current.events.filter((event) => event.name === name);
    const stopped = before.filter(
      (was) =>
        !was.noLongerSent && !after.some((now) => now.version === was.version && !now.noLongerSent),
    );
    const stoppedAll = stopped.length > 0 && after.every((event) => event.noLongerSent);
    if (stoppedAll && allowed.has(name))
      findings.notes.push(`${name} is no longer sent (allowed by ${allowedBreaksFile}).`);
    else if (stoppedAll) findings.breaks.push(noLongerSent(name, name));
    else if (sentVersionsKept)
      // A version gone from the catalogue is reported below, as a shape that left it.
      for (const { version } of stopped.filter((was) =>
        after.some((now) => now.version === was.version),
      ))
        findings.breaks.push(noLongerSent(`${name} v${String(version)}`, name));

    // Allowed or not, a name no longer sent keeps its released shapes: stored events still use them.
    for (const { version, schema } of before) {
      const where = `${name} v${String(version)}`;
      const now = after.find((event) => event.version === version);
      if (now === undefined) findings.breaks.push(goneFromCatalogue(where));
      else new ShapeComparison(where, findings).compare(schema, now.schema, '');
    }
  }
  return findings;
}

/**
 * Whether this release (`current`) keeps every event name and version of the last release's event catalogue
 * file, telling `say` its progress and warnings and `complain` each break. True when there is nothing to
 * compare with.
 */
export const eventCatalogueKeepsReleasedShapes = (
  current: Version,
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean =>
  releasedFileKept(
    {
      path: eventCataloguePath,
      promise,
      writeIt: 'Run `pnpm api:types` to write it.',
      compare: compareEventCatalogues,
      kept: (tag) => `no breaking event changes since ${tag}.`,
    },
    current,
    say,
    complain,
  );
