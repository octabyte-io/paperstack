import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeToken } from '../access-tokens/token-format.js';
import { bearer } from '../testing/access-tokens.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { Clock } from '../clock/clock.js';
import { linkHash } from '../database/link-token.js';
import { startApi } from '../start-api.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** What a call answers: status, `WWW-Authenticate` and the body. */
async function answerOf(response: Response) {
  return {
    status: response.status,
    wwwAuthenticate: response.headers.get('www-authenticate'),
    body: await response.json(),
  };
}

// Ann Lee, the Owner of Acme Docs, runs the plugin Robot, which Bo Chen's Other Co runs too. When
// she turns Robot off or uninstalls it, its tokens in Acme Docs end at once; Other Co's keep working.
describe('a plugin token ends when its plugin is turned off or uninstalled', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };

  beforeAll(async () => {
    await folder.add('robot', { manifest: testManifest('robot', { displayName: 'Robot' }) });
    stack = await startPluginStack({ folder });
  });

  beforeEach(async () => {
    await stack.reset();
    other = await addOtherOrganization(stack.databaseUrl);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const documents = async (token: string) =>
    answerOf(await fetch(`${stack.url}/api/v1/documents`, { headers: bearer(token) }));
  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const tokenOfOther = () =>
    addPluginToken({ api: stack.api, databaseUrl: stack.databaseUrl, owner: other });

  it('answers its tokens after turning off the same 401 as a bad access token, in that organization only', async () => {
    const first = await addPluginToken(stack);
    const second = await addPluginToken(stack);
    const others = await tokenOfOther();
    expect((await documents(first)).status).toBe(200);

    expect((await post('robot/disable')).status).toBe(200);

    const bad = await documents(makeToken());
    expect(bad.status).toBe(401);
    expect(await documents(first)).toEqual(bad);
    expect(await documents(second)).toEqual(bad);
    expect((await documents(others)).status).toBe(200);
  });

  it('makes a new working token once turned on again, while the old one stays ended', async () => {
    const old = await addPluginToken(stack);
    expect((await post('robot/disable')).status).toBe(200);

    expect((await post('robot/enable', { approvedScopes: [] })).status).toBe(200);
    const fresh = await addPluginToken(stack);

    expect((await documents(fresh)).status).toBe(200);
    expect((await documents(old)).status).toBe(401);
  });

  it('makes no token while the plugin is off', async () => {
    await addPluginToken(stack);
    expect((await post('robot/disable')).status).toBe(200);

    await expect(addPluginToken(stack)).rejects.toThrow('is off');
  });

  it('answers its tokens after uninstalling the same 401 as a bad access token, in that organization only', async () => {
    const token = await addPluginToken(stack);
    const others = await tokenOfOther();
    expect((await post('robot/disable')).status).toBe(200);

    expect((await deletePlugin(stack.url, stack.cookie, 'robot')).status).toBe(204);

    expect(await documents(token)).toEqual(await documents(makeToken()));
    expect((await documents(others)).status).toBe(200);
  });
});

// Ann's Acme Docs runs Robot, Ghost and Oldie. The api restarts after Ghost's folder went missing and
// Oldie stopped fitting this PaperStack: both are held off, so their tokens end; Robot's keep working.
describe('a plugin token ends when its plugin is held off', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await folder.add('robot', { manifest: testManifest('robot') });
    await folder.add('oldie', { manifest: testManifest('oldie', { paperstack: '<0.1.0' }) });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  const status = async (token: string) =>
    (await fetch(`${harness.url}/api/v1/documents`, { headers: bearer(token) })).status;

  it('ends the tokens of plugins found missing or not fitting as the api starts', async () => {
    const robot = await addPluginToken(harness, { name: 'robot' });
    const ghost = await addPluginToken(harness, { name: 'ghost' });
    const oldie = await addPluginToken(harness, { name: 'oldie' });
    expect([await status(robot), await status(ghost), await status(oldie)]).toEqual([
      200, 200, 200,
    ]);

    const restarted = await startApi(
      testApiEnv(harness.databaseUrl, { PLUGINS_PATH: folder.path }),
      {
        logger: new RecordingLogger(),
      },
    );
    await restarted.close();

    expect([await status(robot), await status(ghost), await status(oldie)]).toEqual([
      200, 401, 401,
    ]);
  });
});

// Robot's tokens pile up as the worker renews them every hour and as Ann turns it off. The sweep,
// once as the api starts and then daily, deletes every one that ended or expired.
describe('sweeping ended and expired plugin tokens', () => {
  const clock = new TestClock();
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    clock.set(new Date('2026-06-01T10:00:00.000Z'));
    await folder.add('robot', { manifest: testManifest('robot') });
    harness = await startUploadHarness({ clock, env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('deletes the ended and the expired ones and keeps the working one', async () => {
    await addPluginToken(harness);
    clock.set(new Date('2026-06-01T12:00:00.000Z'));
    const working = await addPluginToken(harness);
    const ended = await addPluginToken(harness);
    await harness.sql(
      `update plugin_tokens set ended_at = now() where token_hash = '${linkHash(ended)}'`,
    );
    expect(await harness.sql('select count(*)::int as count from plugin_tokens')).toEqual([
      { count: 3 },
    ]);

    const restarted = await startApi(
      testApiEnv(harness.databaseUrl, { PLUGINS_PATH: folder.path }),
      {
        logger: new RecordingLogger(),
        createApp: swapProviders({ provide: Clock, useValue: clock }),
      },
    );
    await restarted.close();

    expect(await harness.sql('select token_hash from plugin_tokens')).toEqual([
      { token_hash: linkHash(working) },
    ]);
  });
});
