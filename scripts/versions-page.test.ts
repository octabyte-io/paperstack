import { describe, expect, it } from 'vitest';

import { type FrozenFiles, missingVersionsPageLines } from './versions-page.ts';

const noFiles: FrozenFiles = { reports: [] };

/** The New PaperStack versions page, its "Allowed breaks and deprecations" part naming `names` in backticks. */
const page = (...names: string[]) =>
  `# New PaperStack versions\n\n## Allowed breaks and deprecations\n\n${names.map((name) => `- \`${name}\` changed.\n`).join('')}\n## Next\n`;

/** The parts the page misses, each with the name it must show. */
function missing(input: { allowedBreaks?: string; files?: FrozenFiles; page?: string }): string[] {
  return missingVersionsPageLines({
    allowedBreaks: input.allowedBreaks ?? '',
    files: input.files ?? noFiles,
    page: input.page,
  }).breaks.map(({ place, change }) => `${place}: ${/`([^`]+)`$/.exec(change)?.[1] ?? change}`);
}

describe('allowed-breaks lines on New PaperStack versions', () => {
  const allowedBreaks = [
    '# A note asks for nothing.',
    'GET /api/v1/documents removed the required property `title`. Reason: titles moved.',
    'Event document.trashed is no longer sent. Reason: trash is gone.',
    '@octabyte-io/paperstack-plugin-sdk: function definePlugin: "x" changed to "y". Security fix: a hole.',
    '@octabyte-io/paperstack-plugin-sdk/data: the entry: removed. Reason: moved.',
    'Plugin manifest: ui.toolbar: removed or renamed. Reason: toolbars are gone.',
    'Plugin manifest: ui.menu: removed or renamed. Not a break, because it was never read.',
  ].join('\n');

  it('asks a line for each real break and security fix, by the name of what it changes', () => {
    expect(missing({ allowedBreaks, page: page() })).toEqual([
      'allowed-breaks.txt line 2: GET /api/v1/documents',
      'allowed-breaks.txt line 3: document.trashed',
      'allowed-breaks.txt line 4: definePlugin',
      'allowed-breaks.txt line 5: @octabyte-io/paperstack-plugin-sdk/data',
      'allowed-breaks.txt line 6: ui.toolbar',
    ]);
  });

  it('passes when the page names each of them', () => {
    const named = page(
      'GET /api/v1/documents',
      'document.trashed',
      'definePlugin',
      '@octabyte-io/paperstack-plugin-sdk/data',
      'ui.toolbar',
    );
    expect(missing({ allowedBreaks, page: named })).toEqual([]);
  });

  it('counts only names in the "Allowed breaks and deprecations" part, and a missing page names nothing', () => {
    const elsewhere =
      '# New PaperStack versions\n\nSee `document.trashed`.\n\n## Allowed breaks and deprecations\n\nNone yet.\n';
    const line = 'Event document.trashed is no longer sent. Reason: gone.';
    expect(missing({ allowedBreaks: line, page: elsewhere })).toHaveLength(1);
    expect(missing({ allowedBreaks: line })).toHaveLength(1);
  });
});

describe('deprecated parts on New PaperStack versions', () => {
  const operation = (marks: object) => ({ operationId: 'x', responses: {}, ...marks });
  const files: FrozenFiles = {
    publicApi: JSON.stringify({
      paths: {
        '/api/v1/folders': {
          get: operation({ deprecated: true }),
          post: operation({ deprecated: true, 'x-experimental': true }),
        },
        '/api/v1/tags': { get: operation({}) },
      },
    }),
    eventCatalogue: JSON.stringify({
      events: [
        { name: 'document.renamed', version: 1, deprecated: { use: 2, since: '1.1' } },
        { name: 'document.renamed', version: 2 },
        {
          name: 'test.tried',
          version: 1,
          experimental: true,
          deprecated: { use: 2, since: '1.1' },
        },
      ],
    }),
    manifestSchema: JSON.stringify({
      properties: {
        ui: {
          properties: {
            toolbar: { type: 'array', deprecated: true, items: {} },
            tried: { deprecated: true, 'x-experimental': 'document.preview' },
          },
        },
        events: { items: { anyOf: [{ properties: { old: { deprecated: true } } }] } },
      },
    }),
    reports: [
      {
        name: 'index.api.md',
        text: [
          '## API Report File for "@octabyte-io/paperstack-plugin-sdk"',
          '',
          '```ts',
          '// @public @deprecated',
          'export function oldPlugin(): void;',
          '',
          '// @public',
          'export interface PluginContext {',
          '    // @deprecated',
          '    readonly logger: Logger;',
          '    log: Logger;',
          '}',
          '',
          '// @public',
          'export function definePlugin(): void;',
          '```',
        ].join('\n'),
      },
      {
        name: 'experimental.api.md',
        text: '## API Report File for "sdk"\n\n```ts\n// @deprecated\nexport const tried: 1;\n```\n',
      },
    ],
  };

  it('asks a line for each deprecated part that is not experimental', () => {
    expect(missing({ files, page: page() })).toEqual([
      'deprecated /api/v1 operation GET /api/v1/folders: GET /api/v1/folders',
      'deprecated event document.renamed v1: document.renamed v1',
      'deprecated manifest part ui.toolbar: ui.toolbar',
      'deprecated manifest part events[].old: events[].old',
      'deprecated @octabyte-io/paperstack-plugin-sdk declaration oldPlugin: oldPlugin',
      'deprecated @octabyte-io/paperstack-plugin-sdk declaration PluginContext.logger: PluginContext.logger',
    ]);
  });

  it('passes when the page names each of them', () => {
    const named = page(
      'GET /api/v1/folders',
      'document.renamed v1',
      'ui.toolbar',
      'events[].old',
      'oldPlugin',
      'PluginContext.logger',
    );
    expect(missing({ files, page: named })).toEqual([]);
  });
});
