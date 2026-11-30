import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { callApi } from '../testing/folder-access.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// `GET /api/v1/plugin-ui` for the five ADR 0107 extension points (ADR 0111, ADR 0101 rule 6): each
// plugin's tab, fact lines, list actions and row-menu items, in its manifest's order, with what the
// web app needs to order and gate them, narrowed to what the person's role lets through. A settings
// section is never listed: the web app learns it from the admin-only plugin read.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;
type Role = 'owner' | 'admin' | 'member' | 'viewer';

/** Saves plugin `name` installed in the harness owner's organization, on or off. */
const install = (harness: Harness, name: string, enabled: boolean) =>
  harness.sql(
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
     values ($1, $2, '1.0.0', $3, $4, $4, now())
     on conflict (organization_id, name) do update set enabled = $3`,
    [harness.owner.organizationId, name, enabled, harness.owner.userId],
  );

const tab = { key: 'history', title: 'Check history', call: 'history', kind: 'read' };
const facts = [
  { key: 'checked', label: 'Checked', call: 'facts', kind: 'read' },
  { key: 'marked', label: 'Marked', call: 'facts', kind: 'read' },
  { key: 'noted', label: 'Noted', call: 'notes', kind: 'read' },
];
const markMany = {
  key: 'mark-many',
  label: 'Mark',
  icon: 'stamp',
  job: 'mark-all',
  needs: 'documents.edit',
  confirm: null,
};
const countMany = {
  key: 'count-many',
  label: 'Count',
  icon: 'list-checks',
  job: 'count-all',
  needs: 'documents.download',
  confirm: 'Count them?',
};
const peek = {
  key: 'peek-row',
  label: 'Peek',
  icon: 'eye',
  call: 'peek',
  kind: 'read',
  confirm: null,
};
const mark = {
  key: 'mark-row',
  label: 'Mark',
  icon: 'stamp',
  call: 'mark',
  kind: 'change',
  confirm: 'Mark it?',
};
const inspect = {
  key: 'inspect-row',
  label: 'Inspect',
  icon: 'search',
  call: 'inspect',
  kind: 'change',
  confirm: null,
};

/** What each role is given at the points PaperStack draws itself, in the manifest's order. */
const byRole: Record<Role, { listActions: unknown[]; rowMenu: unknown[] }> = {
  owner: { listActions: [markMany, countMany], rowMenu: [peek, mark, inspect] },
  admin: { listActions: [markMany, countMany], rowMenu: [peek, mark, inspect] },
  member: { listActions: [markMany, countMany], rowMenu: [peek, mark] },
  viewer: { listActions: [countMany], rowMenu: [peek] },
};

describe('the plugin UI of the ADR 0107 extension points', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;
  const cookies: Partial<Record<Role, string>> = {};

  /** The plugins `plugin-ui` answers `role`, which must be a 200. */
  async function pluginsFor(role: Role): Promise<unknown> {
    const answer = await callApi(harness.url, cookies[role] ?? '', 'GET', '/api/v1/plugin-ui');
    expect(answer.status).toBe(200);
    return (JSON.parse(answer.text) as { plugins: unknown }).plugins;
  }

  beforeAll(async () => {
    // The check itself is not official; the same plugin under the name Hello is (the folder holds
    // the very copy PaperStack was built with), so its tab shows natively.
    await addExtensionPointsCheck(folder);
    await addExtensionPointsCheck(folder, 'hello', { displayName: 'Hello' });
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: folder.path,
    });
    cookies.owner = harness.cookie;
    for (const role of ['admin', 'member', 'viewer'] as const) {
      const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
        name: `A ${role}`,
        email: `${role}@example.com`,
      });
      cookies[role] = await signIn(harness.url, person);
    }
    await install(harness, extensionPointsCheck, true);
    await install(harness, 'hello', true);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it.each(['owner', 'admin', 'member', 'viewer'] as const)(
    'gives the %s the tab, fact lines, list actions and row-menu items their role lets through, never the settings section',
    async (role) => {
      expect(await pluginsFor(role)).toEqual([
        {
          name: extensionPointsCheck,
          displayName: 'Extension points check',
          version: '1.0.0',
          file: null,
          css: null,
          frame: expect.stringMatching(
            /^\/api\/v1\/plugins\/extension-points-check\/ui\/[0-9a-f]{64}\/frame$/u,
          ) as unknown,
          toolbar: [],
          actions: [],
          sections: [],
          // Not official: its tab shows in its frame.
          tabs: [tab],
          facts,
          ...byRole[role],
        },
        {
          name: 'hello',
          displayName: 'Hello',
          version: '1.0.0',
          file: expect.stringMatching(/^\/api\/v1\/plugins\/hello\/ui\/[0-9a-f]+\.js$/u) as unknown,
          css: null,
          frame: null,
          toolbar: [],
          actions: [],
          sections: [],
          tabs: [tab],
          facts,
          ...byRole[role],
        },
      ]);
    },
  );

  it('lists nothing for a plugin that is off', async () => {
    await install(harness, extensionPointsCheck, false);
    try {
      expect(await pluginsFor('owner')).toEqual([expect.objectContaining({ name: 'hello' })]);
    } finally {
      await install(harness, extensionPointsCheck, true);
    }
  });
});
