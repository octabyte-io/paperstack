import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { readEntriesWithEvents } from '../testing/audit.js';
import { postPlugin } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** Puts version `version` of the robot plugin, asking for `scopes`, in the folder. */
const robotAt = (folder: TestPluginsFolder, version: string, scopes: string[]) =>
  folder.add('robot', { manifest: testManifest('robot', { version, scopes }) });

describe('a new plugin version asking for other scopes (ADR 0073)', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let url: string;
  let token: string;

  beforeAll(async () => {
    await robotAt(folder, '1.0.0', ['documents:read']);
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    url = harness.url;
    token = await addPluginToken(harness, { scopes: ['documents:read'] });
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function restart(): Promise<void> {
    ({ url } = await harness.restartApi());
  }

  const robot = async () =>
    (await fetch(`${url}/api/v1/plugins/robot`, { headers: { cookie: harness.cookie } })).json();

  const approve = (approvedScopes: unknown) =>
    postPlugin(url, harness.cookie, 'robot/approve-scopes', { approvedScopes });

  /** What the plugin's token gets reading documents and making a tag. */
  async function tokenCalls(name: string) {
    const read = await fetch(`${url}/api/v1/documents`, { headers: bearer(token) });
    const made = await fetch(`${url}/api/v1/tags`, {
      method: 'POST',
      headers: { ...bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ name, color: 'blue' }),
    });
    return {
      read: read.status,
      made: made.status,
      madeCode: made.ok ? null : ((await made.json()) as { code: string }).code,
    };
  }

  const scopeEntries = () =>
    readEntriesWithEvents(
      url,
      harness.cookie,
      'activity=plugin.scopes_approved&activity=plugin.scopes_dropped',
    );

  it('keeps a plugin asking for more running on its old approval, with the new scope refused', async () => {
    await robotAt(folder, '1.1.0', ['documents:read', 'tags:write']);

    await restart();

    expect(await robot()).toMatchObject({
      version: '1.1.0',
      scopes: ['documents:read', 'tags:write'],
      state: 'enabled',
      installed: { version: '1.1.0', enabled: true, approvedScopes: ['documents:read'] },
    });
    expect(await tokenCalls('Paid')).toEqual({
      read: 200,
      made: 403,
      madeCode: 'insufficient_scope',
    });
    expect(await scopeEntries()).toEqual([]);
  });

  it('refuses an approval that leaves out a new scope or names one not asked for, saving nothing', async () => {
    const leftOut = await approve([]);
    const notAsked = await approve(['tags:write', 'folders:write']);

    expect(leftOut).toMatchObject({ status: 422, body: { code: 'plugin_scopes_not_approved' } });
    expect(notAsked).toMatchObject({ status: 422, body: { code: 'plugin_scopes_not_approved' } });
    expect(await robot()).toMatchObject({ installed: { approvedScopes: ['documents:read'] } });
    expect(await scopeEntries()).toEqual([]);
  });

  it('approves the new scopes at once, recorded with who, the scopes added and the full list', async () => {
    const approved = await approve(['tags:write']);

    expect(approved).toMatchObject({
      status: 200,
      body: {
        state: 'enabled',
        installed: {
          enabled: true,
          approvedScopes: ['documents:read', 'tags:write'],
          approvedBy: { id: harness.owner.userId },
        },
      },
    });
    expect(await tokenCalls('Paid')).toEqual({ read: 200, made: 201, madeCode: null });
    const entries = await scopeEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      activity: 'plugin.scopes_approved',
      doer: { kind: 'person', userId: harness.owner.userId },
      subject: { kind: 'plugin', id: 'robot', name: 'Robot' },
      details: {
        version: '1.1.0',
        scopesAdded: ['tags:write'],
        approvedScopes: ['documents:read', 'tags:write'],
      },
      event: {
        name: 'plugin.updated',
        version: 1,
        subject: { kind: 'plugin', id: 'robot' },
        data: {
          changes: {
            approvedScopes: { from: ['documents:read'], to: ['documents:read', 'tags:write'] },
          },
        },
      },
    });
  });

  it('refuses approving when nothing is new to approve', async () => {
    expect(await approve(['tags:write'])).toMatchObject({
      status: 409,
      body: { code: 'plugin_nothing_to_approve' },
    });
    expect(await scopeEntries()).toHaveLength(1);
  });

  it('drops the scopes a version no longer asks for at once, recorded by System, asking nothing', async () => {
    await robotAt(folder, '1.2.0', ['documents:read']);

    await restart();

    expect(await robot()).toMatchObject({
      version: '1.2.0',
      state: 'enabled',
      installed: { version: '1.2.0', enabled: true, approvedScopes: ['documents:read'] },
    });
    expect(await tokenCalls('Due')).toEqual({
      read: 200,
      made: 403,
      madeCode: 'insufficient_scope',
    });
    const [dropped] = await scopeEntries();
    expect(dropped).toMatchObject({
      activity: 'plugin.scopes_dropped',
      doer: { kind: 'system', userId: null },
      subject: { kind: 'plugin', id: 'robot', name: 'Robot' },
      details: {
        version: '1.2.0',
        scopesDropped: ['tags:write'],
        approvedScopes: ['documents:read'],
      },
      event: {
        name: 'plugin.updated',
        data: {
          changes: {
            approvedScopes: { from: ['documents:read', 'tags:write'], to: ['documents:read'] },
          },
        },
      },
    });
  });
});
