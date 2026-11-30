// The manifest's JSON Schema, published as the package's `manifest.schema.json` so an editor
// flags a mistake in `manifest.json` offline. Made from the same rules as the manifest check.
import { z } from 'zod';

import {
  type DeprecatedParts,
  deprecatedParts,
  deprecationLine,
  pathOfPoint,
  stepsOf,
} from './deprecated-parts.js';
import { pluginCallsSchema } from './plugin-calls.js';
import { sentVersions } from './event-entries.js';
import { hearableEvents } from './plugin-events.js';
import { pluginCommandsSchema, pluginJobsSchema } from './plugin-jobs.js';
import { pluginSettingsSchema } from './plugin-settings.js';
import { pluginUISchema, sectionLists } from './plugin-ui.js';
import {
  ignoredField,
  nameLength,
  namePattern,
  optionalFields,
  rangePattern,
  requiredFields,
  versionPattern,
} from './rules.js';
import { type Scope, scopes, scopesGiving } from './scopes.js';

const listOf = (names: readonly string[], description: string) => ({
  description,
  type: 'array',
  items: { enum: names },
  uniqueItems: true,
});

/** Each `events` entry hearing `event`: its bare name and its name with each version still sent. */
const entriesOf = (event: string) => [
  event,
  ...(sentVersions[event]?.versions ?? []).map((version) => `${event}@${String(version)}`),
];

/** For each scope some events need: when `events` lists one of them, `scopes` must give it. */
function eventsNeedTheirScopes() {
  const needed = new Map<Scope, string[]>();
  for (const [event, scope] of hearableEvents)
    needed.set(scope, [...(needed.get(scope) ?? []), ...entriesOf(event)]);
  return [...needed].map(([scope, events]) => ({
    if: { properties: { events: { type: 'array', contains: { enum: events } } } },
    then: { properties: { scopes: { type: 'array', contains: { enum: scopesGiving(scope) } } } },
  }));
}

/** A list's JSON Schema, made from the Zod schema the manifest check reads it with. */
function listSchema(list: z.ZodType) {
  const schema = z.toJSONSchema(list, { target: 'draft-07', io: 'input' });
  // The manifest's own `$schema` covers it.
  return Object.fromEntries(Object.entries(schema).filter(([field]) => field !== '$schema'));
}

/** A part of a JSON Schema, as this file reads and marks it. */
interface SchemaNode {
  description?: string;
  deprecated?: boolean;
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
}

/**
 * The schemas the value at `steps` below `node` is read with, going into a list's entries and
 * into each alternative on the way.
 */
function schemasAt(node: SchemaNode, steps: readonly string[]): SchemaNode[] {
  const [step, ...rest] = steps;
  if (step === undefined) return [node];
  const own = node.properties?.[step];
  const inner = [node.items, ...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])];
  return [
    ...(own === undefined ? [] : schemasAt(own, rest)),
    ...inner.flatMap((child) => (child === undefined ? [] : schemasAt(child, steps))),
  ];
}

/** Marks each part of `deprecated` in the manifest's `properties`, its line after its description. */
function markDeprecated(properties: Record<string, SchemaNode>, deprecated: DeprecatedParts): void {
  const marks = [
    ...Object.entries(deprecated.fields),
    ...Object.entries(deprecated.extensionPoints).map(
      ([point, mark]) =>
        [pathOfPoint(point as keyof typeof deprecated.extensionPoints), mark] as const,
    ),
  ];
  for (const [path, mark] of marks) {
    const nodes = schemasAt({ properties }, stepsOf(path));
    if (nodes.length === 0) throw new Error(`No manifest field "${path}" to mark deprecated`);
    const line = deprecationLine(mark);
    for (const node of nodes) {
      node.deprecated = true;
      node.description = [node.description, line.charAt(0).toUpperCase() + line.slice(1)]
        .filter((part) => part !== undefined)
        .join(' ');
    }
  }
}

/** The manifest's JSON Schema, as a plain object, each part of `deprecated` marked. */
export function manifestSchema(deprecated: DeprecatedParts = deprecatedParts) {
  const properties = {
    [ignoredField]: { description: 'Where an editor finds this schema; ignored.', type: 'string' },
    name: {
      description:
        "The plugin's name, which never changes: lowercase letters, digits and single dashes, starting with a letter.",
      type: 'string',
      minLength: nameLength.min,
      maxLength: nameLength.max,
      pattern: namePattern,
    },
    version: {
      description: "The plugin's semantic version, such as 1.2.0 or 1.2.0-beta.1.",
      type: 'string',
      pattern: versionPattern,
    },
    displayName: { description: 'The name people see.', type: 'string', minLength: 1 },
    description: { description: 'What the plugin does, in a line.', type: 'string' },
    paperstack: {
      description: 'The PaperStack versions the plugin fits, as an npm-style range such as ^0.9.0.',
      type: 'string',
      pattern: rangePattern,
    },
    scopes: listOf(scopes, 'The scopes the plugin asks for, as an access token holds them.'),
    events: listOf(
      [...hearableEvents.keys()].flatMap(entriesOf),
      'The events the plugin hears, each once: a bare name (the version sent at 1.0) or a name with the version it hears, such as document.moved@2. Each needs a scope that lets the plugin see its thing.',
    ),
    settings: listSchema(pluginSettingsSchema),
    jobs: listSchema(pluginJobsSchema),
    commands: listSchema(pluginCommandsSchema),
    calls: listSchema(pluginCallsSchema),
    ui: {
      ...listSchema(pluginUISchema),
      // A section is the UI file's code, so a block with a section, a tab or a settings section
      // needs the file.
      if: {
        anyOf: sectionLists.map((list) => ({
          properties: { [list]: { type: 'array', minItems: 1 } },
          required: [list],
        })),
      },
      then: { properties: { file: { type: 'string' } }, required: ['file'] },
    },
    requires: {
      description:
        'The plugins it needs, each by name with the versions that will do, as an npm-style range such as >=1.0.0.',
      type: 'object',
      propertyNames: { minLength: nameLength.min, maxLength: nameLength.max, pattern: namePattern },
      additionalProperties: { type: 'string', pattern: rangePattern },
    },
    experimental: {
      description:
        'The experimental features the plugin uses, such as document.preview. A manifest using one it does not list is refused, so opting in is always a choice; an experimental feature may change in a minor PaperStack release. The parts of this schema that are experimental are marked x-experimental with their feature.',
      type: 'array',
      items: { type: 'string' },
    },
  } satisfies Record<
    (typeof requiredFields | typeof optionalFields)[number] | typeof ignoredField,
    object
  >;
  markDeprecated(properties as Record<string, SchemaNode>, deprecated);
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'PaperStack plugin manifest',
    description: "A PaperStack plugin's manifest.json: who the plugin is and what it asks for.",
    type: 'object',
    properties,
    required: requiredFields,
    additionalProperties: false,
    allOf: eventsNeedTheirScopes(),
  };
}
