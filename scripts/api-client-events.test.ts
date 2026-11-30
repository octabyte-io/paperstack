import { describe, expect, it } from 'vitest';

import { apiClientEvents } from './api-client-events.ts';

/** A public file's `webhooks` entry for one event name and version, keyed as the api writes it. */
function webhookOf(name: string, version: number) {
  return {
    [`${name} v${String(version)}`]: {
      post: {
        summary: `${name}, version ${String(version)}`,
        requestBody: {
          content: {
            'application/json': {
              schema: {
                allOf: [{ $ref: '#/components/schemas/EventEnvelope' }],
                type: 'object',
                properties: { name: { const: name }, version: { const: version } },
              },
            },
          },
        },
      },
    },
  };
}

describe('apiClientEvents', () => {
  it("lists each event name's versions, each read from its webhook, with the highest as latest", () => {
    const file = apiClientEvents({
      paths: {},
      webhooks: {
        ...webhookOf('folder.moved', 1),
        ...webhookOf('document.moved', 2),
        ...webhookOf('document.moved', 10),
        ...webhookOf('document.moved', 1),
      },
    });
    expect(file).toContain(
      [
        'export interface EventVersions {',
        "  'folder.moved': {",
        '    latest: 1;',
        "    versions: { 1: Payload<'folder.moved v1'> };",
        '  };',
        "  'document.moved': {",
        '    latest: 10;',
        "    versions: { 1: Payload<'document.moved v1'>; 2: Payload<'document.moved v2'>; 10: Payload<'document.moved v10'> };",
        '  };',
        '}',
      ].join('\n'),
    );
    expect(file).toContain("import type { webhooks } from './operations.gen.js';");
  });

  it('writes an empty catalogue for a file with no events', () => {
    expect(apiClientEvents({ paths: {} })).toContain('export interface EventVersions {}');
  });

  it("fails on a webhook whose schema doesn't name its event and version", () => {
    expect(() =>
      apiClientEvents({
        paths: {},
        webhooks: {
          'tag.created v1': {
            post: {
              requestBody: { content: { 'application/json': { schema: { properties: {} } } } },
            },
          },
        },
      }),
    ).toThrow('The webhook tag.created v1 names no event name and version');
  });
});
