import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import {
  addSettingsCheck,
  saveSettings,
  secretsOf,
  settingsOf,
} from '../testing/settings-check-plugin.js';
import { addPerson, signIn } from '../testing/users.js';

/** A secret that shows up wherever any part of it is written down. */
const apiKey = 'sk-live-7d1f9c0a4b2e4e8c9f3a6b5d2c1e0f9a';

describe('plugin secrets over HTTP', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder);
    await folder.add('settings-twin', {
      manifest: testManifest('settings-twin', {
        settings: [{ key: 'apiKey', type: 'secret', label: 'API key' }],
      }),
    });
    stack = await startPluginStack({ folder });
    expect((await postPlugin(stack.url, stack.cookie, 'settings-check/install')).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const read = () => settingsOf(stack.url, stack.cookie);
  const save = (settings: Record<string, unknown>) =>
    saveSettings(stack.url, stack.cookie, settings);
  const secretRows = () =>
    stack.sql(`select key, value from plugin_secrets order by key`) as Promise<
      { key: string; value: string }[]
    >;

  it('reads each secret after the plain settings, with no value, only whether it is set', async () => {
    const { body } = await read();
    const settings = body.settings as Record<string, unknown>[];

    expect(settings.slice(-2)).toEqual([
      {
        key: 'apiKey',
        type: 'secret',
        label: 'API key',
        help: null,
        required: true,
        state: 'notSet',
        setAt: null,
        setBy: null,
      },
      {
        key: 'webhookToken',
        type: 'secret',
        label: 'Webhook token',
        help: null,
        required: false,
        state: 'notSet',
        setAt: null,
        setBy: null,
      },
    ]);
    expect(body.missingRequired).toEqual(['signature', 'apiKey']);
  });

  it('saves a secret locked, then shows it as set with who set it and when', async () => {
    const saved = await save({ apiKey, webhookToken: 'whk-1234567890' });

    expect(saved.status).toBe(200);
    expect(saved).toEqual(await read());
    expect(secretsOf(saved.body)).toEqual({
      apiKey: {
        state: 'set',
        setAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) as unknown,
        setBy: {
          id: stack.owner.userId,
          name: 'Ann Lee',
          email: 'Ann@Example.com',
          deactivated: false,
        },
      },
      webhookToken: expect.objectContaining({ state: 'set' }) as unknown,
    });
    expect(saved.body.missingRequired).toEqual(['signature']);
    // The stored value is locked: version, key id, IV and sealed text, nothing in plain text.
    for (const { value } of await secretRows()) {
      expect(value).toMatch(/^v1\.[0-9a-f]{8}\.[\w-]{16}\.[\w-]+$/);
    }
  });

  it('clears an optional secret with null, but refuses to clear a required one', async () => {
    const cleared = await save({ webhookToken: null });

    expect(secretsOf(cleared.body)).toMatchObject({
      apiKey: { state: 'set' },
      webhookToken: { state: 'notSet', setAt: null, setBy: null },
    });
    expect(await save({ apiKey: null })).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'settings.apiKey', message: 'API key can’t be left empty' }] },
    });
  });

  it('refuses a secret over 4,096 characters', async () => {
    expect(await save({ webhookToken: 'x'.repeat(4097) })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [
          {
            field: 'settings.webhookToken',
            message: 'Webhook token must be at most 4,096 characters',
          },
        ],
      },
    });
    expect((await save({ webhookToken: 'x'.repeat(4096) })).status).toBe(200);
  });

  it('records secrets only as set, replaced or cleared, never comparing with the old one', async () => {
    await save({ webhookToken: null });
    await save({ webhookToken: 'whk-first' });
    await save({ webhookToken: 'whk-first', apiKey });
    await save({ webhookToken: null });
    await save({ webhookToken: null });

    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed');

    expect(entries.slice(0, 3).map(({ details }) => details)).toEqual([
      { webhookToken: { label: 'Webhook token', change: 'cleared' } },
      {
        apiKey: { label: 'API key', change: 'replaced' },
        webhookToken: { label: 'Webhook token', change: 'replaced' },
      },
      { webhookToken: { label: 'Webhook token', change: 'set' } },
    ]);
  });

  it('never gives a secret back: not in any answer, audit entry, event or database row', async () => {
    await save({ apiKey });
    const text = (value: unknown) => JSON.stringify(value);
    const answers = [
      await read(),
      await save({ greeting: 'Hey' }),
      await fetch(`${stack.url}/api/v1/plugins`, { headers: { cookie: stack.cookie } }).then(
        (response) => response.json(),
      ),
      await fetch(`${stack.url}/api/v1/plugins/settings-check`, {
        headers: { cookie: stack.cookie },
      }).then((response) => response.json()),
      await readEntriesWithEvents(stack.url, stack.cookie),
    ];
    const rows = [
      await secretRows(),
      await stack.sql('select * from audit_entries'),
      await stack.sql('select * from events'),
      await stack.sql('select * from plugin_settings'),
    ];

    for (const written of [...answers, ...rows].map(text)) {
      expect(written).not.toContain(apiKey);
      expect(written).not.toContain(apiKey.slice(8, 24));
    }
  });

  it('reads a stored value copied to another setting, plugin or organization as unreadable', async () => {
    const [locked] = (await secretRows()).filter(({ key }) => key === 'apiKey');
    if (!locked) throw new Error('No saved API key');
    await save({ webhookToken: null });
    const copyTo = async (organizationId: string, name: string, key: string) => {
      const [installed] = (await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by)
         values ($1, $2, '1.0.0', $3)
         on conflict (organization_id, name) do update set version = excluded.version
         returning id, installed_by`,
        [organizationId, name, stack.owner.userId],
      )) as [{ id: string; installed_by: string }];
      await stack.sql(
        `insert into plugin_secrets (installed_plugin_id, key, value, set_by, set_at)
         values ($1, $2, $3, $4, now())`,
        [installed.id, key, locked.value, installed.installed_by],
      );
    };

    await copyTo(stack.owner.organizationId, 'settings-check', 'webhookToken');
    await copyTo(stack.owner.organizationId, 'settings-twin', 'apiKey');
    const other = await addOtherOrganization(stack.databaseUrl);
    const admin = await addPerson(stack.databaseUrl, other.organizationId, 'admin', {
      email: 'admin@other.example.com',
    });
    await copyTo(other.organizationId, 'settings-check', 'apiKey');

    expect(secretsOf((await read()).body)).toMatchObject({
      apiKey: { state: 'set' },
      webhookToken: { state: 'unreadable' },
    });
    const twin = await fetch(`${stack.url}/api/v1/plugins/settings-twin/settings`, {
      headers: { cookie: stack.cookie },
    });
    expect(secretsOf((await twin.json()) as Record<string, unknown>)).toMatchObject({
      apiKey: { state: 'unreadable' },
    });
    const otherAnswer = await settingsOf(stack.url, await signIn(stack.url, admin));
    expect(secretsOf(otherAnswer.body)).toMatchObject({ apiKey: { state: 'unreadable' } });
  });

  it('reads a changed stored value as unreadable, never as empty', async () => {
    await stack.sql(
      `update plugin_secrets set value = overlay(value placing (case when substr(value, length(value) - 9, 1) = 'A' then 'B' else 'A' end) from length(value) - 9 for 1)
       where key = 'apiKey' and installed_plugin_id in (select id from installed_plugins where name = 'settings-check' and organization_id = $1)`,
      [stack.owner.organizationId],
    );
    const { body } = await read();

    expect(secretsOf(body)).toMatchObject({ apiKey: { state: 'unreadable' } });
    expect(body.missingRequired).toContain('apiKey');
    // Entering it again makes it readable.
    expect(secretsOf((await save({ apiKey })).body)).toMatchObject({ apiKey: { state: 'set' } });
  });
});
