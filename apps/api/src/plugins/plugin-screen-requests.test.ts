import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '../roles/scopes.js';
import { emptyAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { addGreeter } from '../testing/call-plugins.js';
import { addDocuments } from '../testing/documents.js';
import { limitDocument, limitFolder } from '../testing/folder-access.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// A request through a plugin screen (ADR 0091): the person's own sign-in plus the header naming
// the plugin. It gets never more than the person, and never more than the plugin: the person's
// role and access, the plugin's approved scopes and the plugin's Sight, checked fresh every time.

const header = 'paperstack-plugin';
const unknownId = '01900000-0000-7000-8000-000000000000';

describe('a request through a plugin screen', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let viewerCookie: string;
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;

  beforeAll(async () => {
    await addGreeter(folder, 'word-count');
    await addGreeter(folder, 'needy', {
      settings: [{ key: 'apiKey', type: 'text', label: 'API key', required: true }],
    });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      name: 'Vi Lee',
      email: 'vi@example.com',
    });
    viewerCookie = await signIn(harness.url, viewer);
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql("update organizations set default_level = 'delete'");
    await install('word-count', ['documents:read', 'documents:write']);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Saves plugin `name` installed and on in the owner's organization, approved for `scopes`. */
  async function install(name: string, scopes: readonly Scope[]): Promise<void> {
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by,
                                      switched_by, switched_at, approved_scopes, approved_by, approved_at)
       values ($1, $2, '1.0.0', true, $3, $3, now(), $4, $3, now())
       on conflict (organization_id, name) do update set enabled = true, approved_scopes = $4`,
      [harness.owner.organizationId, name, harness.owner.userId, scopes],
    );
  }

  /** Calls `path` signed in with `cookie`, through plugin `plugin` when given: status and body. */
  async function call(
    cookie: string,
    method: string,
    path: string,
    { plugin = 'word-count', body }: { plugin?: string | null; body?: unknown } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetch(`${harness.url}${path}`, {
      method,
      headers: {
        cookie,
        ...(plugin === null ? {} : { [header]: plugin }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as never) : {} };
  }

  /** One document in folder `folderId` (the top when `null`), answering its id. */
  async function addDocumentIn(folderId: string | null): Promise<string> {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql('update documents set folder_id = $2 where id = $1', [id, folderId]);
    return id;
  }

  /** Adds folder `name` at the top, straight in the database, and answers its id. */
  async function addFolder(name: string): Promise<string> {
    const [row] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text`,
      [harness.owner.organizationId, name, harness.owner.userId],
    );
    return String(row?.id);
  }

  it('reads and changes what both the person and the plugin may', async () => {
    const id = await addDocumentIn(null);

    const read = await call(harness.cookie, 'GET', `/api/v1/documents/${id}`);
    const changed = await call(harness.cookie, 'PATCH', `/api/v1/documents/${id}`, {
      body: { title: 'Through the plugin' },
    });

    expect(read.status).toBe(200);
    expect(changed).toMatchObject({ status: 200, body: { title: 'Through the plugin' } });
  });

  it('records a change as the person’s, naming the plugin it came through, never as the plugin’s', async () => {
    const id = await addDocumentIn(null);
    await emptyAuditLog(harness.databaseUrl);

    await call(memberCookie, 'PATCH', `/api/v1/documents/${id}`, { body: { title: 'By Mo' } });
    await call(memberCookie, 'PATCH', `/api/v1/documents/${id}`, {
      plugin: null,
      body: { title: 'By Mo again' },
    });

    const entries = await readEntriesWithEvents(harness.url, harness.cookie);
    expect(
      entries.map(({ doer, accessToken, throughPlugin, event }) => ({
        doer: { kind: doer.kind, userId: doer.userId, pluginName: doer.pluginName },
        accessToken,
        throughPlugin,
        eventDoer: event?.kept ? event.doer : event,
      })),
    ).toEqual(
      [null, 'word-count'].map((throughPlugin) => ({
        doer: { kind: 'person', userId: member.userId, pluginName: null },
        accessToken: null,
        throughPlugin,
        eventDoer: { kind: 'person', userId: member.userId, pluginName: null },
      })),
    );
  });

  it('refuses a Viewer a change, as it would without the plugin, though the plugin may change', async () => {
    const id = await addDocumentIn(null);

    const withPlugin = await call(viewerCookie, 'PATCH', `/api/v1/documents/${id}`, {
      body: { title: 'By Vi' },
    });
    const without = await call(viewerCookie, 'PATCH', `/api/v1/documents/${id}`, {
      plugin: null,
      body: { title: 'By Vi' },
    });

    expect(withPlugin).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(withPlugin).toEqual(without);
  });

  it('refuses the Owner what the plugin’s approved scopes don’t cover, naming the scope', async () => {
    await install('word-count', ['documents:read']);
    const id = await addDocumentIn(null);

    const changed = await call(harness.cookie, 'PATCH', `/api/v1/documents/${id}`, {
      body: { title: 'Not allowed' },
    });

    expect(changed.status).toBe(403);
    expect(changed.body.code).toBe('insufficient_scope');
    expect(changed.body.detail).toContain('`documents:write`');
  });

  it('hides a limited folder and a limited document from the Owner, in reads, lists and counts', async () => {
    const hr = await addFolder('HR');
    await limitFolder(harness.url, harness.cookie, hr, [member.userId]);
    const inHr = await addDocumentIn(hr);
    const limited = await addDocumentIn(null);
    await limitDocument(harness.url, harness.cookie, limited, [
      { userId: member.userId, level: 'delete' },
    ]);
    const open = await addDocumentIn(null);
    const [tag] = await harness.sql(
      `insert into tags (organization_id, name, color, created_by) values ($1, 'Paid', 'red', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    for (const id of [inHr, limited, open]) {
      await harness.sql('insert into document_tags (document_id, tag_id) values ($1, $2)', [
        id,
        tag?.id,
      ]);
    }

    const missing = await call(harness.cookie, 'GET', `/api/v1/documents/${unknownId}`);
    const list = await call(harness.cookie, 'GET', '/api/v1/documents');
    const tags = await call(harness.cookie, 'GET', '/api/v1/tags');
    const ownTags = await call(harness.cookie, 'GET', '/api/v1/tags', { plugin: null });

    expect(missing).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    for (const id of [inHr, limited]) {
      const hidden = await call(harness.cookie, 'GET', `/api/v1/documents/${id}`);
      expect(JSON.parse(JSON.stringify(hidden).replaceAll(id, unknownId))).toEqual(missing);
    }
    const folders = await call(harness.cookie, 'GET', '/api/v1/folders');
    const ownFolders = await call(harness.cookie, 'GET', '/api/v1/folders', { plugin: null });
    expect(folders.body.items).toEqual([]);
    expect(ownFolders.body.items).toMatchObject([{ id: hr }]);
    expect((list.body.items as { id: string }[]).map((item) => item.id)).toEqual([open]);
    expect(tags.body.items).toMatchObject([{ name: 'Paid', documentCount: 1 }]);
    expect(ownTags.body.items).toMatchObject([{ name: 'Paid', documentCount: 3 }]);
  });

  it('never reaches what a person sees but no plugin does, for a Member named on a limited folder', async () => {
    const hr = await addFolder('HR');
    await limitFolder(harness.url, harness.cookie, hr, [member.userId]);
    const inHr = await addDocumentIn(hr);

    const own = await call(memberCookie, 'GET', `/api/v1/documents/${inHr}`, { plugin: null });
    const through = await call(memberCookie, 'GET', `/api/v1/documents/${inHr}`);

    expect(own.status).toBe(200);
    expect(through).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
  });

  it('answers internal endpoints and endpoints about the person with 403 not_for_plugins', async () => {
    for (const path of ['/api/v1/me', '/api/v1/plugin-ui', '/api/v1/plugins']) {
      expect(await call(harness.cookie, 'GET', path)).toMatchObject({
        status: 403,
        body: { code: 'not_for_plugins' },
      });
    }
  });

  it('refuses the plugin-call endpoint, so a screen can run no plugin’s calls this way', async () => {
    const id = await addDocumentIn(null);

    const ran = await call(harness.cookie, 'POST', '/api/v1/plugin-calls/word-count/greet', {
      body: { documentId: id, input: {} },
    });

    expect(ran).toMatchObject({ status: 403, body: { code: 'not_for_plugins' } });
  });

  it('refuses at once with 403 plugin_not_enabled once the plugin is off, uninstalled or held off', async () => {
    const path = '/api/v1/documents';
    expect((await call(harness.cookie, 'GET', path)).status).toBe(200);

    await harness.sql("update installed_plugins set enabled = false where name = 'word-count'");
    const off = await call(harness.cookie, 'GET', path);
    await harness.sql("delete from installed_plugins where name = 'word-count'");
    const uninstalled = await call(harness.cookie, 'GET', path);
    await install('needy', ['documents:read']);
    const heldOff = await call(harness.cookie, 'GET', path, { plugin: 'needy' });
    await install('gone', ['documents:read']);
    const notInFolder = await call(harness.cookie, 'GET', path, { plugin: 'gone' });

    for (const refused of [off, uninstalled, heldOff, notInFolder]) {
      expect(refused).toMatchObject({ status: 403, body: { code: 'plugin_not_enabled' } });
    }
  });

  it('refuses a plugin nobody installed exactly as one turned off, so nothing tells which exist', async () => {
    await harness.sql("update installed_plugins set enabled = false where name = 'word-count'");

    const off = await call(harness.cookie, 'GET', '/api/v1/documents');
    const unknown = await call(harness.cookie, 'GET', '/api/v1/documents', {
      plugin: 'no-such-plugin',
    });
    const blank = await call(harness.cookie, 'GET', '/api/v1/documents', { plugin: '' });

    expect(unknown).toEqual(off);
    expect(blank).toEqual(off);
  });

  it('gives an ended session the normal 401', async () => {
    const cookie = await signIn(harness.url, member);
    await harness.sql('delete from sessions where user_id = $1', [member.userId]);

    const answer = await call(cookie, 'GET', '/api/v1/documents');

    expect(answer).toMatchObject({ status: 401, body: { code: 'not_signed_in' } });
    memberCookie = await signIn(harness.url, member);
  });
});
