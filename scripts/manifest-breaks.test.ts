// The manifest schema comparison, on small hand-written old and new schemas: anything the schema now accepts
// less of fails naming the exact place, anything it accepts more of passes. The last tests run
// `pnpm breaking-changes` for real against a throwaway repo, as `pnpm check` and the release do.
import { beforeEach, describe, expect, it } from 'vitest';

import { compareManifestSchemas } from './manifest-breaks.ts';
import { manifestSchemaPath } from './repo.ts';
import { type ThrowawayRepo, throwawayRepo } from './throwaway-repo.ts';
import { parseVersion } from './version.ts';

type Schema = Record<string, unknown>;

/** A small manifest schema: a name, scopes from a list, and `ui` with two extension points. */
function manifestSchema(change: (schema: Schema) => void = () => undefined): Schema {
  const schema: Schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', pattern: '^[a-z][a-z0-9-]*$', minLength: 2, maxLength: 40 },
      scopes: {
        type: 'array',
        items: { enum: ['documents:read', 'documents:write'] },
        maxItems: 5,
        minItems: 0,
      },
      kind: { const: 'plugin' },
      priority: { type: 'integer', minimum: 0, maximum: 10 },
      ui: {
        type: 'object',
        additionalProperties: false,
        properties: {
          toolbar: { type: 'array', items: { type: 'object', properties: {} } },
          sidebar: { type: 'array', items: { type: 'object', properties: {} } },
        },
      },
    },
    required: ['name'],
  };
  change(schema);
  return schema;
}

const text = (schema: Schema) => `${JSON.stringify(schema, null, 2)}\n`;

const properties = (schema: Schema, ...path: string[]): Record<string, Schema> =>
  path.reduce<Schema>(
    (inner, name) => (inner.properties as Record<string, Schema>)[name] as Schema,
    schema,
  ).properties as Record<string, Schema>;

const property = (schema: Schema, ...path: string[]): Schema =>
  path.reduce<Schema>(
    (inner, name) => (inner.properties as Record<string, Schema>)[name] as Schema,
    schema,
  );

const before1 = { compared: parseVersion('0.12.0'), current: parseVersion('0.13.0') };
const within1 = { compared: parseVersion('1.0.0'), current: parseVersion('1.1.0') };
const up2 = { compared: parseVersion('1.4.0'), current: parseVersion('2.0.0') };

/** The breaks, as printed, from the default schema to the changed one, within 1.x unless `versions` say so. */
function breaksOf(
  change: (schema: Schema) => void,
  { allowedBreaks = '', versions = within1 } = {},
): string[] {
  return compareManifestSchemas({
    released: text(manifestSchema()),
    current: text(manifestSchema(change)),
    allowedBreaks,
    versions,
  }).breaks.map(({ promise, place, change: what }) => `${promise}: ${place}: ${what}`);
}

describe('the manifest schema comparison', () => {
  it('passes an unchanged schema', () => {
    expect(breaksOf(() => undefined)).toEqual([]);
  });

  it('fails on a removed or renamed extension point', () => {
    expect(
      breaksOf((schema) => {
        const ui = properties(schema, 'ui');
        ui.topBar = ui.toolbar as Schema;
        delete ui.toolbar;
      }),
    ).toEqual([
      'Plugin manifest: ui.toolbar: removed or renamed, so a manifest that uses it is now refused',
    ]);
  });

  it('fails on a removed top-level field', () => {
    expect(breaksOf((schema) => delete properties(schema).priority)).toEqual([
      'Plugin manifest: priority: removed or renamed, so a manifest that uses it is now refused',
    ]);
  });

  it('fails on a new required field', () => {
    expect(breaksOf((schema) => (schema.required = ['name', 'scopes']))).toEqual([
      'Plugin manifest: scopes: now required, so a manifest without it is now refused',
    ]);
  });

  it('fails on a removed enum value', () => {
    expect(
      breaksOf(
        (schema) => ((property(schema, 'scopes').items as Schema).enum = ['documents:read']),
      ),
    ).toEqual([
      'Plugin manifest: scopes[]: no longer takes `documents:write`, so a manifest that uses it is now refused',
    ]);
  });

  it('fails on a changed const value', () => {
    expect(breaksOf((schema) => (property(schema, 'kind').const = 'extension'))).toEqual([
      'Plugin manifest: kind: no longer takes `plugin`, so a manifest that uses it is now refused',
    ]);
  });

  it('fails on a list of values where any was taken', () => {
    expect(breaksOf((schema) => (property(schema, 'name').enum = ['hello']))).toEqual([
      'Plugin manifest: name: now takes only `hello`, so a manifest with any other value is now refused',
    ]);
  });

  it('fails on a lower maxItems or maxLength', () => {
    expect(
      breaksOf((schema) => {
        property(schema, 'scopes').maxItems = 4;
        property(schema, 'name').maxLength = 30;
      }),
    ).toEqual([
      'Plugin manifest: name: maxLength went down from 40 to 30, so a manifest that used the old limit may now be refused',
      'Plugin manifest: scopes: maxItems went down from 5 to 4, so a manifest that used the old limit may now be refused',
    ]);
  });

  it('fails on a higher minLength, minItems or minimum', () => {
    expect(
      breaksOf((schema) => {
        property(schema, 'name').minLength = 3;
        property(schema, 'scopes').minItems = 1;
        property(schema, 'priority').minimum = 1;
      }),
    ).toEqual([
      'Plugin manifest: name: minLength went up from 2 to 3, so a manifest that used the old limit may now be refused',
      'Plugin manifest: scopes: minItems went up from 0 to 1, so a manifest that used the old limit may now be refused',
      'Plugin manifest: priority: minimum went up from 0 to 1, so a manifest that used the old limit may now be refused',
    ]);
  });

  it('fails on a new limit where there was none', () => {
    expect(breaksOf((schema) => (property(schema, 'ui', 'toolbar').maxItems = 3))).toEqual([
      'Plugin manifest: ui.toolbar: maxItems is new (3), so a manifest that used the old limit may now be refused',
    ]);
  });

  it('fails on a changed pattern', () => {
    expect(breaksOf((schema) => (property(schema, 'name').pattern = '^[a-z]+$'))).toEqual([
      'Plugin manifest: name: pattern changed from `^[a-z][a-z0-9-]*$` to `^[a-z]+$`, so a manifest that matched the old one may now be refused',
    ]);
  });

  it('fails on a changed type', () => {
    expect(breaksOf((schema) => (property(schema, 'priority').type = 'string'))).toEqual([
      'Plugin manifest: priority: type changed from integer to string, so a manifest that used the old type is now refused',
    ]);
  });

  it('fails on fields it no longer lets through unlisted', () => {
    expect(
      breaksOf(
        (schema) =>
          ((property(schema, 'ui', 'toolbar').items as Schema).additionalProperties = false),
      ),
    ).toEqual([
      'Plugin manifest: ui.toolbar[]: now refuses fields it does not list, so a manifest that used one is now refused',
    ]);
  });

  it('passes what accepts more: a new optional field or extension point, a new list value, a higher max, a lower min, a wider type, a dropped pattern', () => {
    expect(
      breaksOf((schema) => {
        properties(schema).description = { type: 'string' };
        properties(schema, 'ui').tabs = { type: 'array' };
        (property(schema, 'scopes').items as Schema).enum = [
          'documents:read',
          'documents:write',
          'tags:read',
        ];
        property(schema, 'kind').const = undefined;
        property(schema, 'kind').enum = ['plugin', 'theme'];
        property(schema, 'scopes').maxItems = 10;
        property(schema, 'name').maxLength = 64;
        property(schema, 'name').minLength = 1;
        property(schema, 'priority').minimum = -5;
        property(schema, 'priority').type = 'number';
        delete property(schema, 'name').pattern;
        property(schema, 'name').description = 'The plugin name';
      }),
    ).toEqual([]);
  });

  it('flags a change inside an if/then, oneOf or allOf rule for a person to judge', () => {
    const rule = (then: Schema) => ({
      if: { properties: { scopes: { contains: { const: 'documents:write' } } } },
      then,
    });
    const released = manifestSchema((schema) => {
      schema.allOf = [rule({ required: ['name'] })];
      property(schema, 'ui', 'toolbar').items = {
        oneOf: [{ type: 'object' }, { type: 'string' }],
      };
      property(schema, 'ui').if = { required: ['toolbar'] };
      property(schema, 'ui').then = { required: ['sidebar'] };
    });
    const current = manifestSchema((schema) => {
      schema.allOf = [rule({ required: ['name', 'kind'] })];
      property(schema, 'ui', 'toolbar').items = { oneOf: [{ type: 'object' }] };
      property(schema, 'ui').if = { required: ['toolbar'] };
      property(schema, 'ui').then = { required: ['sidebar', 'tabs'] };
    });
    const { breaks } = compareManifestSchemas({
      released: text(released),
      current: text(current),
      allowedBreaks: '',
      versions: within1,
    });
    expect(breaks.map(({ place, change }) => `${place}: ${change}`)).toEqual([
      'allOf[0]: its `then` rule changed, so a person must judge whether it now refuses a manifest it accepted',
      'ui: its `then` rule changed, so a person must judge whether it now refuses a manifest it accepted',
      'ui.toolbar[]: its `oneOf` rule changed, so a person must judge whether it now refuses a manifest it accepted',
    ]);
  });

  /** A schema whose events need `documents:read` when one of `needing` is heard. */
  const withEvents = (events: string[], needing: string[]) =>
    manifestSchema((schema) => {
      properties(schema).events = { type: 'array', items: { enum: events } };
      schema.allOf = [
        {
          if: { properties: { events: { type: 'array', contains: { enum: needing } } } },
          then: {
            properties: { scopes: { type: 'array', contains: { enum: ['documents:read'] } } },
          },
        },
      ];
    });

  it('passes a new event or event version added to the list of events needing a scope', () => {
    const released = withEvents(
      ['document.created', 'document.moved'],
      ['document.created', 'document.moved'],
    );
    const current = withEvents(
      ['document.created', 'document.moved', 'document.moved@2', 'document.shared'],
      ['document.created', 'document.moved', 'document.moved@2', 'document.shared'],
    );

    expect(
      compareManifestSchemas({
        released: text(released),
        current: text(current),
        allowedBreaks: '',
        versions: within1,
      }).breaks,
    ).toEqual([]);
  });

  it('flags an event the released schema took newly needing a scope, naming the rule', () => {
    const events = ['document.created', 'document.moved'];
    const { breaks } = compareManifestSchemas({
      released: text(withEvents(events, ['document.created'])),
      current: text(withEvents(events, ['document.created', 'document.moved'])),
      allowedBreaks: '',
      versions: within1,
    });

    expect(breaks.map(({ place, change }) => `${place}: ${change}`)).toEqual([
      'allOf[0]: its `if` rule changed, so a person must judge whether it now refuses a manifest it accepted',
    ]);
  });

  it('skips the parts marked x-experimental with their feature', () => {
    const released = manifestSchema((schema) => {
      properties(schema).labs = { 'x-experimental': 'labs.notes', type: 'string', maxLength: 10 };
      properties(schema, 'ui').drawer = { 'x-experimental': 'labs.notes', type: 'array' };
      schema.allOf = [{ oneOf: [{ 'x-experimental': 'labs.notes', required: ['labs'] }] }];
    });
    const current = manifestSchema((schema) => {
      properties(schema).labs = { 'x-experimental': 'labs.notes', type: 'integer' };
      schema.allOf = [{ oneOf: [{ 'x-experimental': 'labs.notes', required: ['labs', 'name'] }] }];
    });
    expect(
      compareManifestSchemas({
        released: text(released),
        current: text(current),
        allowedBreaks: '',
        versions: within1,
      }).breaks,
    ).toEqual([]);
  });
});

describe('the manifest schema comparison under the major-number rule', () => {
  const removeToolbar = (schema: Schema) => delete properties(schema, 'ui').toolbar;
  const realBreakLine =
    'Plugin manifest: ui.toolbar: removed or renamed, so a manifest that uses it is now refused. Reason: the toolbar became the actions point.';
  const falseAlarmLine =
    'Plugin manifest: ui.toolbar: removed or renamed, so a manifest that uses it is now refused. Not a break, because no manifest could use it yet.';

  it('accepts a real-break line in 0.x, noting what it excused', () => {
    const findings = compareManifestSchemas({
      released: text(manifestSchema()),
      current: text(manifestSchema(removeToolbar)),
      allowedBreaks: `# notes\n${realBreakLine}\n`,
      versions: before1,
    });
    expect(findings.breaks).toEqual([]);
    expect(findings.notes).toEqual([
      'ui.toolbar: removed or renamed, so a manifest that uses it is now refused (allowed by allowed-breaks.txt).',
    ]);
  });

  it('accepts a real-break line when the major goes up', () => {
    expect(breaksOf(removeToolbar, { allowedBreaks: realBreakLine, versions: up2 })).toEqual([]);
  });

  it('refuses a real-break line within 1.x, so the break fails too', () => {
    expect(breaksOf(removeToolbar, { allowedBreaks: `\n${realBreakLine}\n` })).toEqual([
      `Plugin manifest: allowed-breaks.txt line 2: "${realBreakLine}" excuses a real break, but this release (1.1.0) keeps the major of v1.0.0, the release it is compared with`,
      'Plugin manifest: ui.toolbar: removed or renamed, so a manifest that uses it is now refused',
    ]);
  });

  it('accepts a false-alarm line at any version', () => {
    expect(breaksOf(removeToolbar, { allowedBreaks: falseAlarmLine })).toEqual([]);
  });

  it('excuses only the break a line names', () => {
    expect(
      breaksOf(
        (schema) => {
          removeToolbar(schema);
          delete properties(schema, 'ui').sidebar;
        },
        { allowedBreaks: falseAlarmLine },
      ),
    ).toEqual([
      'Plugin manifest: ui.sidebar: removed or renamed, so a manifest that uses it is now refused',
    ]);
  });
});

describe('pnpm breaking-changes on the manifest schema', () => {
  let repo: ThrowawayRepo;
  beforeEach(() => {
    repo = throwawayRepo();
  });

  it('fails on a narrowing and says what to do, also --without-docker as pnpm check runs it', () => {
    repo.write(manifestSchemaPath, text(manifestSchema()));
    repo.release('v1.0.0');
    repo.write(
      manifestSchemaPath,
      text(manifestSchema((schema) => delete properties(schema, 'ui').toolbar)),
    );

    for (const args of [[], ['--without-docker']]) {
      const { status, output } = repo.breakingChanges(...args);
      expect(status).toBe(1);
      expect(output).toContain(`comparing ${manifestSchemaPath} with v1.0.0's`);
      expect(output).toContain(
        'Plugin manifest: ui.toolbar: removed or renamed, so a manifest that uses it is now refused',
      );
      expect(output).toContain('No manifest an earlier release accepted may be refused');
    }
  });

  it('passes a schema that accepts more', () => {
    repo.write(manifestSchemaPath, text(manifestSchema()));
    repo.release('v1.0.0');
    repo.write(
      manifestSchemaPath,
      text(manifestSchema((schema) => (properties(schema, 'ui').tabs = { type: 'array' }))),
    );

    const { status, output } = repo.breakingChanges('--without-docker');
    expect(status).toBe(0);
    expect(output).toContain('no manifest the schema of v1.0.0 accepts is refused now.');
  });

  it('skips with the baseline notice when there is no earlier release', () => {
    repo.write(manifestSchemaPath, text(manifestSchema()));
    const { status, output } = repo.breakingChanges('--without-docker');
    expect(status).toBe(0);
    expect(output).toContain(
      `no earlier v* release to compare ${manifestSchemaPath} with, so this release becomes the baseline.`,
    );
  });

  it('skips with the baseline notice when the last release has no manifest schema', () => {
    repo.release('v1.0.0');
    repo.write(manifestSchemaPath, text(manifestSchema()));
    repo.commit('Work after the release');
    const { status, output } = repo.breakingChanges('--without-docker');
    expect(status).toBe(0);
    expect(output).toContain(
      `v1.0.0 has no ${manifestSchemaPath} to compare with, so this release becomes the baseline.`,
    );
  });
});
