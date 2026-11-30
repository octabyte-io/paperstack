import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { linkHash } from '../database/link-token.js';
import { bearer } from '../testing/access-tokens.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// A plugin is a doer of its own (ADR 0076): its work is recorded by its fixed name, with its
// display name and version then, and nothing about a person or a connection.
describe('work done with a plugin token', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const plugins = TestPluginsFolder.make();

  beforeAll(async () => {
    await plugins.add('auto-tag', {
      manifest: testManifest('auto-tag', { displayName: 'Auto-tag by file type' }),
    });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: plugins.path } });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Adds tag `name` with `headers` (a token's, or the owner's cookie by default). */
  async function addTag(
    name: string,
    headers: Record<string, string> = { cookie: harness.cookie },
  ) {
    const response = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', 'user-agent': 'curl/8.5.0' },
      body: JSON.stringify({ name, color: 'blue' }),
    });
    expect(response.status).toBe(201);
  }

  /** The audit log as the owner reads it, newest first. */
  async function log() {
    const response = await fetch(`${harness.url}/api/v1/audit-entries`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { items: Record<string, unknown>[] }).items;
  }

  /** One entry with the event it sent, as the owner reads it. */
  async function entry(id: string) {
    const response = await fetch(`${harness.url}/api/v1/audit-entries/${id}`, {
      headers: { cookie: harness.cookie },
    });
    return (await response.json()) as { event: Record<string, unknown> };
  }

  it('names the plugin by its fixed name, display name and version then, and no person or connection', async () => {
    const token = await addPluginToken(harness, { name: 'auto-tag', version: '1.2.0' });
    await addTag('PDF', bearer(token));

    const [written] = await log();

    expect(written).toMatchObject({
      activity: 'tag.created',
      doer: {
        kind: 'plugin',
        userId: null,
        name: 'Auto-tag by file type',
        email: null,
        pluginName: 'auto-tag',
        pluginVersion: '1.2.0',
      },
      ip: null,
      userAgent: null,
      browser: null,
      os: null,
      accessToken: null,
      fromCommandLine: false,
    });
    expect((await entry(String(written?.id))).event).toMatchObject({
      doer: { kind: 'plugin', userId: null, pluginName: 'auto-tag' },
    });
  });

  it("names no plugin on a person's work", async () => {
    await addTag('Invoice');

    const [written] = await log();

    expect(written?.doer).toMatchObject({
      kind: 'person',
      userId: harness.owner.userId,
      pluginName: null,
      pluginVersion: null,
    });
    expect((await entry(String(written?.id))).event).toMatchObject({
      doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
    });
  });

  it('never keeps the token or its hash in an audit entry or event', async () => {
    const token = await addPluginToken(harness, { name: 'auto-tag' });
    await addTag('PDF', bearer(token));

    const [saved] = await harness.sql(
      `select (select json_agg(a)::text from audit_entries a) as entries,
              (select json_agg(e)::text from events e) as events`,
    );
    const text = `${String(saved?.entries)} ${String(saved?.events)}`;

    expect(text).toContain('auto-tag');
    expect(text).not.toContain(token);
    expect(text).not.toContain(linkHash(token));
  });
});
