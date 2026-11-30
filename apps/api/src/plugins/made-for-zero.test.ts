import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCommand } from '../testing/fake-terminal.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// A plugin made for PaperStack 0.x on a 1.x PaperStack (ADR 0126): every refusal of it, wherever it
// shows, names the case and what to do, not only the range it needs.

describe('a 0.x plugin on PaperStack 1.x', () => {
  const folder = TestPluginsFolder.make();
  const logger = new RecordingLogger();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  /** The refusal of `displayName`, needing `^0.12.0`, on PaperStack 1.0.0. */
  const madeForZero = (displayName: string) =>
    `${displayName} was made for PaperStack 0.x and needs ^0.12.0; this is 1.0.0. Ask its author for a 1.x version.`;

  beforeAll(async () => {
    const old = { paperstack: '^0.12.0' };
    await folder.add('old-new', { manifest: testManifest('old-new', old) });
    await folder.add('old-kept', {
      manifest: testManifest('old-kept', {
        ...old,
        settings: [{ key: 'greeting', type: 'text', label: 'Greeting' }],
        jobs: [{ key: 'sync', label: 'Sync' }],
        commands: [{ key: 'sync', label: 'Sync', description: 'Syncs.', job: 'sync' }],
      }),
    });
    harness = await startUploadHarness({
      logger,
      paperstackVersion: '1.0.0',
      env: { PLUGINS_PATH: folder.path },
    });
    // Installed while an earlier PaperStack ran, off.
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, 'old-kept', '1.0.0', false, $2, $2, now())`,
      [harness.owner.organizationId, harness.owner.userId],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${harness.url}/api/v1/plugins/${path}`, {
      method,
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(async (response) => ({
      status: response.status,
      body: (await response.json()) as Record<string, unknown>,
    }));

  it('logs it as the api starts', () => {
    expect(logger.at('warn')).toEqual(
      expect.arrayContaining([madeForZero('Old-new'), madeForZero('Old-kept')]),
    );
  });

  it('lists it with the 0.x problem, which the plugin list command shows too', async () => {
    const { body } = await call('GET', '');
    const listed = body.plugins as { name: string; problems: string[] }[];

    expect(listed.find(({ name }) => name === 'old-new')?.problems).toEqual([
      madeForZero('Old-new'),
    ]);
    const ran = await runCommand(['plugin', 'list'], harness.commandEnv);
    expect(ran.out.find((line) => line.startsWith('old-new '))).toContain(madeForZero('Old-new'));
  });

  it('refuses installing, turning on and approving it with the 0.x words', async () => {
    const refused = { status: 409, body: { code: 'plugin_doesnt_fit' } };

    expect(await call('POST', 'old-new/install')).toMatchObject({
      ...refused,
      body: { ...refused.body, detail: madeForZero('Old-new') },
    });
    for (const [path, body] of [
      ['old-kept/enable', { approvedScopes: [] }],
      ['old-kept/approve-scopes', { approvedScopes: [] }],
    ] as const) {
      expect(await call('POST', path, body)).toMatchObject({
        ...refused,
        body: { ...refused.body, detail: madeForZero('Old-kept') },
      });
    }
  });

  it('refuses saving its settings and running its commands with the 0.x words', async () => {
    const refusal = {
      status: 409,
      body: { code: 'plugin_doesnt_fit', detail: madeForZero('Old-kept') },
    };

    expect(
      await call('PATCH', 'old-kept/settings', { settings: { greeting: 'Hi' } }),
    ).toMatchObject(refusal);
    await harness.sql(`update installed_plugins set enabled = true where name = 'old-kept'`);
    expect(await call('POST', 'old-kept/commands/sync/run')).toMatchObject(refusal);
  });
});
