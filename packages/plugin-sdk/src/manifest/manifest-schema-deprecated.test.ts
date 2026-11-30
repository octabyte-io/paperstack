import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { manifestSchema } from './manifest-schema.js';

const hello = {
  name: 'hello',
  version: '1.0.0',
  displayName: 'Hello',
  paperstack: '^0.9.0',
  scopes: ['documents:read'],
  events: [],
};

// Nothing is deprecated today: these parts are marked by hand.
describe('the manifest JSON Schema with deprecated parts', () => {
  it('marks each deprecated field and extension point, naming its replacement and release', () => {
    const { properties } = manifestSchema({
      fields: {
        description: { use: 'the README', since: '1.3' },
        'commands[].confirm': { use: 'a job that asks first', since: '1.4' },
      },
      extensionPoints: { 'document.toolbar': { use: 'document.actions', since: '1.5' } },
    });
    const command = properties.commands.items as { properties: Record<string, object> };
    const ui = properties.ui as unknown as { properties: Record<string, object> };

    expect(properties.description).toEqual({
      deprecated: true,
      description:
        'What the plugin does, in a line. Deprecated since PaperStack 1.3: use the README instead. It works until PaperStack 2.0.',
      type: 'string',
    });
    expect(command.properties.confirm).toMatchObject({
      deprecated: true,
      description: expect.stringMatching(
        / Deprecated since PaperStack 1\.4: use a job that asks first instead\. It works until PaperStack 2\.0\.$/,
      ) as unknown,
    });
    expect(ui.properties.toolbar).toMatchObject({
      deprecated: true,
      description: expect.stringMatching(
        / Deprecated since PaperStack 1\.5: use document\.actions instead\. It works until PaperStack 2\.0\.$/,
      ) as unknown,
    });
    expect(properties.name).not.toHaveProperty('deprecated');
    expect(ui.properties.actions).not.toHaveProperty('deprecated');
  });

  it('still passes a manifest using a deprecated part', () => {
    const marked = new Ajv({ strict: true }).compile(
      manifestSchema({
        fields: { description: { use: 'the README', since: '1.3' } },
        extensionPoints: {},
      }),
    );

    expect(marked({ ...hello, description: 'Says hello.' })).toBe(true);
  });

  it('refuses to mark a field the manifest does not have', () => {
    expect(() =>
      manifestSchema({
        fields: { 'commands[].colour': { use: 'x', since: '1.3' } },
        extensionPoints: {},
      }),
    ).toThrow('No manifest field "commands[].colour" to mark deprecated');
  });
});
