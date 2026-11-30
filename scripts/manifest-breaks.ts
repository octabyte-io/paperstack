// The manifest comparison of `pnpm check` and `pnpm breaking-changes`: our own checker for the ADR on SDK and
// manifest breaks. PaperStack reads a plugin's manifest, so no manifest an earlier release accepted may be
// refused: it compares the plugin manifest JSON Schema of the last `v*` release with this release's, part by
// part, and fails on anything it now accepts less of:
//
// - a removed or renamed property (the keys of `ui`, the extension points, included), a new `required` entry,
//   a removed `enum` or `const` value (or a list where any value was taken), a lower or new `maxItems`,
//   `maxLength`, `maximum` or `maxProperties`, a higher or new `minLength`, `minItems`, `minimum` or
//   `minProperties`, new unique items, a changed `pattern` or `format`, a type it no longer takes, and fields
//   no longer let through unlisted (`additionalProperties: false`);
// - any change inside an `if`/`then`/`else`, `oneOf`, `allOf`, `anyOf` or `not` rule, or to a keyword it doesn't
//   know, is flagged for a person to judge, naming the rule (`allOf[0]`): it fails until the allowed-breaks file
//   excuses it. An `if` that only names values more that the released schema never took (a new event or event
//   version in the list of events needing a scope) refuses nothing it accepted, so it passes.
//
// Parts marked `x-experimental` (naming the experimental feature they belong to) are skipped. Additions that
// accept more pass. Lines of the allowed-breaks file that start with the printed break
// (`Plugin manifest: <place>: <change>`) excuse it, within its major-number rule (allowed-breaks.ts).
import { allowedBreaksFile, type ComparisonInput, excusePrintedBreaks } from './allowed-breaks.ts';
import type { Finding, Findings } from './findings.ts';
import {
  experimentalMark,
  isExperimentalPart,
  isSchema,
  type Schema,
  shown,
  valuesOf,
} from './json-schema.ts';
import { manifestSchemaPath, releasedFileKept } from './repo.ts';
import type { Version } from './version.ts';

const promise = 'Plugin manifest';

const breakTodo = `No manifest an earlier release accepted may be refused: undo the change. When it is not a break, copy its line into ${allowedBreaksFile} and end it with "Not a break, because <why>.". A "Reason: <why>." line excuses a real break only in a release that raises the major.`;

const judgeTodo = `A changed rule may refuse a manifest an earlier release accepted. Judge it: when it accepts no less, copy its line into ${allowedBreaksFile} and end it with "Not a break, because <why>."; otherwise undo it.`;

// What changes how a manifest is read only for a person or an editor, never what PaperStack accepts.
const notesOnly = new Set([
  '$schema',
  '$id',
  '$comment',
  'title',
  'description',
  'markdownDescription',
  'default',
  'examples',
  'deprecated',
]);

/** Rules too tangled to compare part by part: any change is for a person to judge. */
const rules = ['if', 'then', 'else', 'oneOf', 'allOf', 'anyOf', 'not', '$ref'];

/** The rules holding a list of rules, each applying to the same value. */
const ruleLists = new Set(['oneOf', 'allOf', 'anyOf']);

const upperLimits = ['maxItems', 'maxLength', 'maximum', 'exclusiveMaximum', 'maxProperties'];
const lowerLimits = ['minItems', 'minLength', 'minimum', 'exclusiveMinimum', 'minProperties'];
const exactStrings = ['pattern', 'format'];

/** Every keyword compared below; any other one that changes is for a person to judge. */
const compared = new Set([
  ...notesOnly,
  ...rules,
  ...upperLimits,
  ...lowerLimits,
  ...exactStrings,
  'type',
  'enum',
  'const',
  'uniqueItems',
  'required',
  'properties',
  'additionalProperties',
  'propertyNames',
  'items',
]);

/** Whether `value` is a schema part marked experimental: `"x-experimental": "<the feature it belongs to>"`. */
/** `value` as JSON with every part marked `x-experimental` reduced to the mark, so changes to them don't count. */
function withoutExperimentalParts(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    isExperimentalPart(inner) ? { [experimentalMark]: true } : inner,
  );
}

/** Whether `released` and `current` differ, leaving out the parts marked experimental. */
const differs = (released: unknown, current: unknown) =>
  withoutExperimentalParts(released) !== withoutExperimentalParts(current);

/**
 * Whether the `if` rule `current` differs from `released` only by values added to its `enum` lists
 * that the matching part of `host` (the released schema the rule applies to) never took, so no
 * manifest `host` accepted meets it newly.
 */
function namesOnlyNewValues(released: unknown, current: unknown, host: unknown): boolean {
  if (!differs(released, current)) return true;
  if (!isSchema(released) || !isSchema(current)) return false;
  const hostSchema = isSchema(host) ? host : {};
  return [...new Set([...Object.keys(released), ...Object.keys(current)])].every((key) => {
    const was = released[key];
    const now = current[key];
    if (!differs(was, now)) return true;
    if (key === 'enum') return addsOnlyUntaken(was, now, hostSchema);
    if (key === 'contains' || key === 'items')
      return namesOnlyNewValues(was, now, hostSchema.items);
    if (key !== 'properties' || !isSchema(was) || !isSchema(now)) return false;
    const hostProperties = isSchema(hostSchema.properties) ? hostSchema.properties : {};
    return [...new Set([...Object.keys(was), ...Object.keys(now)])].every((name) =>
      namesOnlyNewValues(was[name], now[name], hostProperties[name]),
    );
  });
}

/** Whether the value list `current` keeps all of `released` and adds only values `host` never took. */
function addsOnlyUntaken(released: unknown, current: unknown, host: Schema): boolean {
  const taken = valuesOf(host);
  if (!Array.isArray(released) || !Array.isArray(current) || taken === undefined) return false;
  const key = (value: unknown) => JSON.stringify(value);
  const after = new Set(current.map(key));
  const before = new Set(released.map(key));
  const takenKeys = new Set(taken.map(key));
  return (
    released.every((value) => after.has(key(value))) &&
    current.every((value) => before.has(key(value)) || !takenKeys.has(key(value)))
  );
}

/** The types a schema takes, or `undefined` when it takes any. */
function typesOf(schema: Schema): string[] | undefined {
  if (typeof schema.type === 'string') return [schema.type];
  if (Array.isArray(schema.type)) return schema.type.filter((type) => typeof type === 'string');
  return undefined;
}

/** Compares the released manifest schema with this release's, part by part. */
class SchemaComparison {
  readonly breaks: Finding[] = [];

  private narrowed(place: string, change: string): void {
    this.breaks.push({ promise, place, change, todo: breakTodo });
  }

  private judge(place: string, keyword: string): void {
    this.breaks.push({
      promise,
      place,
      change: `its \`${keyword}\` rule changed, so a person must judge whether it now refuses a manifest it accepted`,
      todo: judgeTodo,
    });
  }

  /**
   * Flags each changed rule among `keywords` of `released` → `current` (at `place`, its rules'
   * places starting with `prefix`) for a person to judge, rule by rule inside a list of rules of the
   * same length (`allOf[0]`). `host` is the released schema the rules apply to.
   */
  private compareRules(
    released: Schema,
    current: Schema,
    keywords: Iterable<string>,
    at: { place: string; prefix: string },
    host: Schema,
  ): void {
    for (const keyword of keywords) {
      const was = released[keyword];
      const now = current[keyword];
      if (!differs(was, now) || (keyword === 'if' && namesOnlyNewValues(was, now, host))) continue;
      if (
        !ruleLists.has(keyword) ||
        !Array.isArray(was) ||
        !Array.isArray(now) ||
        was.length !== now.length
      ) {
        this.judge(at.place, keyword);
        continue;
      }
      was.forEach((rule: unknown, index) => {
        const other: unknown = now[index];
        const place = `${at.prefix}${keyword}[${String(index)}]`;
        if (isExperimentalPart(rule) || isExperimentalPart(other)) return;
        if (!isSchema(rule) || !isSchema(other)) {
          if (differs(rule, other)) this.judge(place, keyword);
          return;
        }
        const inner = [...new Set([...Object.keys(rule), ...Object.keys(other)])].filter(
          (name) => !notesOnly.has(name) && !name.startsWith('x-'),
        );
        this.compareRules(rule, other, inner, { place, prefix: `${place}.` }, host);
      });
    }
  }

  compare(released: Schema, current: Schema, path: string): void {
    if (isExperimentalPart(released) || isExperimentalPart(current)) return;
    const place = path === '' ? 'the manifest' : path;
    const changed = (keyword: string) => differs(released[keyword], current[keyword]);

    this.compareRules(
      released,
      current,
      rules,
      { place, prefix: path === '' ? '' : `${path}.` },
      released,
    );
    for (const keyword of new Set([...Object.keys(released), ...Object.keys(current)]))
      if (!compared.has(keyword) && !keyword.startsWith('x-') && changed(keyword))
        this.judge(place, keyword);

    this.compareValues(released, current, place);
    for (const keyword of exactStrings) {
      const now = current[keyword];
      if (now !== undefined && now !== released[keyword]) {
        const from =
          released[keyword] === undefined
            ? 'is new'
            : `changed from ${shown(released[keyword])} to`;
        this.narrowed(
          place,
          `${keyword} ${from} ${shown(now)}, so a manifest that matched the old one may now be refused`,
        );
      }
    }
    this.compareLimits(released, current, place);
    if (current.uniqueItems === true && released.uniqueItems !== true)
      this.narrowed(
        place,
        'items must now be unique, so a manifest that repeats one is now refused',
      );

    this.compareProperties(released, current, path);
    if (isSchema(released.items) && isSchema(current.items))
      this.compare(released.items, current.items, `${path}[]`);
    else if (current.items !== undefined && changed('items')) this.judge(place, 'items');
    if (isSchema(current.propertyNames))
      this.compare(
        isSchema(released.propertyNames) ? released.propertyNames : {},
        current.propertyNames,
        `${place} (its keys)`,
      );
  }

  private compareValues(released: Schema, current: Schema, place: string): void {
    const typesBefore = typesOf(released);
    const typesAfter = typesOf(current);
    const takes = (types: string[], type: string) =>
      types.includes(type) || (type === 'integer' && types.includes('number'));
    if (typesAfter !== undefined && (typesBefore ?? []).some((type) => !takes(typesAfter, type)))
      this.narrowed(
        place,
        `type changed from ${typesBefore?.join(' or ') ?? 'any'} to ${typesAfter.join(' or ')}, so a manifest that used the old type is now refused`,
      );
    else if (
      typesAfter !== undefined &&
      typesBefore === undefined &&
      valuesOf(released) === undefined
    )
      this.narrowed(
        place,
        `now takes only ${typesAfter.join(' or ')}, so a manifest that used another type is now refused`,
      );

    const valuesBefore = valuesOf(released);
    const valuesAfter = valuesOf(current);
    if (valuesAfter === undefined) return;
    if (valuesBefore === undefined) {
      this.narrowed(
        place,
        `now takes only ${valuesAfter.map(shown).join(', ')}, so a manifest with any other value is now refused`,
      );
      return;
    }
    const after = new Set(valuesAfter.map((value) => JSON.stringify(value)));
    for (const value of valuesBefore.filter((value) => !after.has(JSON.stringify(value))))
      this.narrowed(
        place,
        `no longer takes ${shown(value)}, so a manifest that uses it is now refused`,
      );
  }

  private compareLimits(released: Schema, current: Schema, place: string): void {
    const limit = (keyword: string, lower: boolean) => {
      const was = released[keyword];
      const now = current[keyword];
      if (typeof now !== 'number') return;
      const consequence = 'so a manifest that used the old limit may now be refused';
      if (typeof was !== 'number')
        this.narrowed(place, `${keyword} is new (${String(now)}), ${consequence}`);
      else if (lower ? now > was : now < was)
        this.narrowed(
          place,
          `${keyword} went ${lower ? 'up' : 'down'} from ${String(was)} to ${String(now)}, ${consequence}`,
        );
    };
    for (const keyword of upperLimits) limit(keyword, false);
    for (const keyword of lowerLimits) limit(keyword, true);
  }

  private compareProperties(released: Schema, current: Schema, path: string): void {
    const inner = (name: string) => (path === '' ? name : `${path}.${name}`);
    const before = isSchema(released.properties) ? released.properties : {};
    const after = isSchema(current.properties) ? current.properties : {};

    const requiredBefore = new Set(Array.isArray(released.required) ? released.required : []);
    for (const name of Array.isArray(current.required) ? current.required : [])
      if (typeof name === 'string' && !requiredBefore.has(name) && !isExperimentalPart(after[name]))
        this.narrowed(inner(name), 'now required, so a manifest without it is now refused');

    for (const [name, was] of Object.entries(before)) {
      if (isExperimentalPart(was)) continue;
      const now = after[name];
      if (isSchema(now) && isSchema(was)) this.compare(was, now, inner(name));
      else if (now === undefined)
        this.narrowed(inner(name), 'removed or renamed, so a manifest that uses it is now refused');
    }

    const place = path === '' ? 'the manifest' : path;
    const extraBefore = released.additionalProperties;
    const extraAfter = current.additionalProperties;
    if (extraAfter === false && extraBefore !== false)
      this.narrowed(
        place,
        'now refuses fields it does not list, so a manifest that used one is now refused',
      );
    else if (isSchema(extraAfter))
      this.compare(isSchema(extraBefore) ? extraBefore : {}, extraAfter, `${place}.*`);
  }
}

/**
 * Every break and note between the `released` manifest schema's text and this release's (`current`), with the
 * lines of the allowed-breaks file's text the major-number rule accepts for `versions`.
 */
export function compareManifestSchemas(input: ComparisonInput): Findings {
  const comparison = new SchemaComparison();
  comparison.compare(JSON.parse(input.released) as Schema, JSON.parse(input.current) as Schema, '');
  return excusePrintedBreaks(comparison.breaks, input.allowedBreaks, input.versions, promise);
}

/**
 * Whether this release (`current`) still accepts every manifest the last release's manifest schema accepted,
 * telling `say` its progress and `complain` each break. True when there is nothing to compare with.
 */
export const manifestSchemaAcceptsReleasedManifests = (
  current: Version,
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean =>
  releasedFileKept(
    {
      path: manifestSchemaPath,
      promise,
      writeIt:
        'Write it with `pnpm --filter @octabyte-io/paperstack-plugin-sdk exec vitest run -u src/manifest/manifest-schema.test.ts`.',
      compare: compareManifestSchemas,
      kept: (tag) => `no manifest the schema of ${tag} accepts is refused now.`,
    },
    current,
    say,
    complain,
  );
