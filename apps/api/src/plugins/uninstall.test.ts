import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

describe('DELETE /api/v1/plugins/:name', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.addHello();
    stack = await startPluginStack({ folder });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const uninstall = (name: string) => deletePlugin(stack.url, stack.cookie, name);

  it('installs, turns on, turns off and uninstalls Hello, which is back to available', async () => {
    expect((await post('hello/install')).status).toBe(200);
    expect((await post('hello/enable', { approvedScopes: ['documents:read'] })).status).toBe(200);
    expect((await post('hello/disable')).status).toBe(200);

    const answer = await uninstall('hello');

    expect(answer.status).toBe(204);
    const hello = await fetch(`${stack.url}/api/v1/plugins/hello`, {
      headers: { cookie: stack.cookie },
    });
    expect(await hello.json()).toMatchObject({ state: 'available', installed: null });
    expect((await post('hello/disable')).body).toMatchObject({ code: 'plugin_not_installed' });
  });

  it('records plugin.uninstalled and sends its event', async () => {
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.uninstalled',
    );

    expect(entry).toMatchObject({
      activity: 'plugin.uninstalled',
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
      details: { version: '1.0.0', data: 'none' },
      event: {
        name: 'plugin.uninstalled',
        version: 1,
        subject: { kind: 'plugin', id: 'hello' },
        data: { data: 'none' },
      },
    });
  });

  it('starts fresh when installed again: the old approval is gone, so turning on asks again', async () => {
    const installed = await post('hello/install');

    expect(installed).toMatchObject({
      status: 200,
      body: { state: 'installed', installed: { approvedScopes: [], approvedAt: null } },
    });
    expect(await post('hello/enable', { approvedScopes: [] })).toMatchObject({
      status: 422,
      body: { code: 'plugin_scopes_not_approved' },
    });
  });

  it('keeps every entry of the plugin together under its fixed name across the reinstall', async () => {
    const entries = await readAuditLog(stack.url, stack.cookie);

    const hellos = entries.filter(({ subject }) => subject.kind === 'plugin');
    expect(hellos.every(({ subject }) => subject.id === 'hello')).toBe(true);
    expect(hellos.map(({ activity }) => activity)).toEqual([
      'plugin.installed',
      'plugin.uninstalled',
      'plugin.disabled',
      'plugin.enabled',
      'plugin.installed',
    ]);
  });

  it('refuses to uninstall a plugin that is on', async () => {
    expect((await post('hello/enable', { approvedScopes: ['documents:read'] })).status).toBe(200);

    expect(await uninstall('hello')).toMatchObject({
      status: 409,
      body: { code: 'plugin_enabled', detail: 'Hello is on. Turn it off before uninstalling it.' },
    });
    expect((await post('hello/disable')).status).toBe(200);
  });

  it('can’t uninstall a plugin that isn’t installed, or isn’t there', async () => {
    expect((await uninstall('hello')).status).toBe(204);

    expect(await uninstall('hello')).toMatchObject({
      status: 409,
      body: { code: 'plugin_not_installed' },
    });
    expect(await uninstall('nowhere')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
  });
});
