import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { readAuditLog } from '../testing/audit.js';
import { callRunsOf } from '../testing/call-plugins.js';
import { addDocuments } from '../testing/documents.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { pluginCallAnswer, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addPerson, signIn } from '../testing/users.js';

// Settings calls (ADR 0109): a plugin's settings section runs its calls marked `where:
// "settings"`, with no document, for the Owner and Admins only, in a signed-in browser only. A
// settings change call writes `plugin.call_run` naming the person and the plugin, no document.

describe('running a settings call', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let admin: Awaited<ReturnType<typeof addPerson>>;
  const cookies: Record<'admin' | 'member' | 'viewer', string> = {
    admin: '',
    member: '',
    viewer: '',
  };

  beforeAll(async () => {
    await addExtensionPointsCheck(folder);
    await addExtensionPointsCheck(folder, 'sleeper');
    await addExtensionPointsCheck(folder, 'needy', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    await addExtensionPointsCheck(folder, 'too-new', { paperstack: '>=99' });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn(extensionPointsCheck, ['documents:read']);
    admin = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    cookies.admin = await signIn(stack.url, admin);
    for (const role of ['member', 'viewer'] as const) {
      const person = await addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
        name: `A ${role}`,
        email: `${role}@example.com`,
      });
      cookies[role] = await signIn(stack.url, person);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Runs `call` of `plugin` with `body`, sending `headers`: status and body. */
  const run = (
    headers: Record<string, string>,
    call: string,
    body: Record<string, unknown> = {},
    plugin = extensionPointsCheck,
  ) => pluginCallAnswer(stack.url, headers, plugin, call, body);

  /** Saves plugin `name` installed in the Owner's organization, on or off, as an install would. */
  const install = (name: string, enabled: boolean) =>
    stack.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, $2, '1.0.0', $3, $4, $4, now())
       on conflict (organization_id, name) do update set enabled = $3`,
      [stack.owner.organizationId, name, enabled, stack.owner.userId],
    );

  const runs = () => callRunsOf(workerLog, extensionPointsCheck).length;

  it('lets the Owner and an Admin run one, its code handed no document', async () => {
    for (const [cookie, name, role] of [
      [stack.cookie, 'Ann Lee', 'owner'],
      [cookies.admin, 'Omar Ali', 'admin'],
    ] as const) {
      expect(await run({ cookie }, 'rules', { input: { show: 'all' } })).toEqual({
        status: 200,
        body: {
          answer: {
            greeting: `Hello, ${name}`,
            call: 'rules',
            documentId: null,
            input: { show: 'all' },
          },
        },
      });
      expect(callRunsOf(workerLog, extensionPointsCheck).at(-1)?.facts).toEqual({
        where: 'settings',
        documentId: null,
        input: { show: 'all' },
        person: expect.objectContaining({ name, role }) as unknown,
      });
    }
  });

  it('refuses a Member and a Viewer with 403 not_allowed, its code never started', async () => {
    const before = runs();

    for (const role of ['member', 'viewer'] as const) {
      for (const call of ['rules', 'clear']) {
        expect(await run({ cookie: cookies[role] }, call)).toMatchObject({
          status: 403,
          body: { code: 'not_allowed' },
        });
      }
    }
    expect(runs()).toBe(before);
  });

  it('refuses any access token and any plugin token with 403, its code never started', async () => {
    const before = runs();
    const ownerToken = await addAccessToken(stack.databaseUrl, stack.owner.membershipId);
    const adminToken = await addAccessToken(stack.databaseUrl, admin.membershipId);
    const pluginToken = await addPluginToken(stack, { name: extensionPointsCheck });

    for (const token of [ownerToken.token, adminToken.token, pluginToken]) {
      for (const call of ['rules', 'clear']) {
        expect((await run(bearer(token), call)).status).toBe(403);
      }
    }
    expect(runs()).toBe(before);
  });

  it('refuses a plugin that is off, held off or waiting for settings with the codes of other calls, no code run', async () => {
    await install('sleeper', false);
    await install('needy', true);
    await install('too-new', true);
    await install('ghost', true);

    for (const [plugin, code] of [
      ['sleeper', 'plugin_off'],
      ['needy', 'plugin_needs_settings'],
      ['too-new', 'plugin_doesnt_fit'],
      ['ghost', 'plugin_held_off'],
    ] as const) {
      expect(await run({ cookie: stack.cookie }, 'clear', {}, plugin)).toMatchObject({
        status: 409,
        body: { code },
      });
    }
    for (const plugin of ['sleeper', 'needy', 'too-new'])
      expect(callRunsOf(workerLog, plugin)).toEqual([]);
  });

  it('refuses a document call with no document and a settings call with one, no code run', async () => {
    const [documentId = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);
    const before = runs();

    expect(await run({ cookie: stack.cookie }, 'peek')).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'documentId', message: 'Peek runs on a document: send its id.' }],
      },
    });
    expect(await run({ cookie: stack.cookie }, 'rules', { documentId })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [
          { field: 'documentId', message: 'Rules runs from the settings page, on no document.' },
        ],
      },
    });
    expect(runs()).toBe(before);
  });

  it('writes one plugin.call_run entry for a change call, naming the person and no document; a read call writes nothing', async () => {
    const callRuns = () => readAuditLog(stack.url, stack.cookie, 'activity=plugin.call_run');
    const before = await callRuns();

    expect((await run({ cookie: cookies.admin }, 'rules')).status).toBe(200);
    expect(await callRuns()).toEqual(before);

    expect((await run({ cookie: cookies.admin }, 'clear')).status).toBe(200);
    const added = (await callRuns()).filter(({ id }) => !before.some((old) => old.id === id));
    expect(added).toEqual([
      expect.objectContaining({
        activity: 'plugin.call_run',
        doer: expect.objectContaining({
          kind: 'person',
          userId: admin.userId,
          name: 'Omar Ali',
        }) as unknown,
        subject: { kind: 'plugin', id: extensionPointsCheck, name: 'Extension points check' },
        details: {
          plugin: extensionPointsCheck,
          pluginName: 'Extension points check',
          call: 'clear',
          label: 'Clear history',
        },
      }),
    ]);
  });
});
