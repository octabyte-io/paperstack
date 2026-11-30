import { readFileSync } from 'node:fs';

import { checkManifest, paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import hello from './index.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as { $schema: string; paperstack: string };

describe("Hello's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('passes the manifest check PaperStack reads it with', () => {
    expect(checkManifest(manifest).ok).toBe(true);
  });

  it('shows its hello call as the toolbar button "Say hello", with no UI file', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        ui: { toolbar: [{ label: 'Say hello', icon: 'hand', call: 'hello' }] },
      },
    });
    expect(manifest).not.toHaveProperty('ui.file');
  });

  it('fits the PaperStack it sits in', () => {
    const { version } = readJson(new URL('../../../package.json', import.meta.url)) as {
      version: string;
    };

    expect(paperstackFit(manifest.paperstack, version)).toEqual({ fits: true });
  });
});

describe('Hello', () => {
  /** Each line Hello logged, with the organization's id swapped for `<organization>`. */
  const linesOf = (log: readonly { level: string; message: string }[]) =>
    log.map(
      ({ level, message }) => `${level}: ${message.replace(/[0-9a-f-]{36}$/u, '<organization>')}`,
    );

  it('says hello in the log as it is installed and turned on', async () => {
    await using ps = await createTestEnvironment({ plugin: hello, manifest });

    expect(linesOf(ps.log)).toEqual([
      'info: Hello 1.0.0 is installed in organization <organization>',
      'info: Hello 1.0.0 is on in organization <organization>',
    ]);
  });

  it('says hello in the log as it is turned off', async () => {
    await using ps = await createTestEnvironment({ plugin: hello, manifest });

    await ps.plugin.disable();

    expect(linesOf(ps.log).at(-1)).toBe('info: Hello 1.0.0 is off in organization <organization>');
  });

  it('says hello to the person who runs its hello call', async () => {
    const answer = await hello.calls.hello({
      where: 'document',
      documentId: '0193a6f0-0a1b-7c2d-8e3f-4a5b6c7d8e03',
      input: null,
      person: { id: '0193a6f0-0a1b-7c2d-8e3f-4a5b6c7d8e04', name: 'Omar Ali', role: 'viewer' },
    });

    expect(answer).toEqual({ message: 'Hello, Omar Ali!' });
  });
});
