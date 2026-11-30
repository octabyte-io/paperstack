import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MembershipRole } from '../database/schema/index.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** What each role may do, spelled out by hand from the spec's role table. */
/** The routes only a plugin token may call: a person gets `plugin_only` before their role is read. */
const pluginOnlyRoutes = new Set(['PUT /api/v1/documents/:id/versions/:number/plugin-text']);

const roleTable: Record<MembershipRole, string[]> = {
  owner: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'trash.deleteForGood',
    'folders.manage',
    'folders.delete',
    'folders.manageAccess',
    'tags.create',
    'tags.manage',
    'fields.manage',
    'team.view',
    'team.invite',
    'team.changeRole',
    'team.deactivate',
    'organization.editSettings',
    'organization.export',
    'email.sendTest',
    'audit.view',
    'accessTokens.manageAll',
    'plugins.manage',
    'system.view',
  ],
  admin: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'trash.deleteForGood',
    'folders.manage',
    'folders.delete',
    'folders.manageAccess',
    'tags.create',
    'tags.manage',
    'fields.manage',
    'team.view',
    'team.invite',
    'team.changeRole',
    'team.deactivate',
    'organization.editSettings',
    'organization.export',
    'email.sendTest',
    'audit.view',
    'accessTokens.manageAll',
    'plugins.manage',
    'system.view',
  ],
  member: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'folders.manage',
    'folders.manageAccess',
    'tags.create',
  ],
  viewer: ['documents.view', 'documents.download'],
};

const anyRole = 'any role';

/** Every signed-in endpoint and the action it needs, written by hand. */
const whoMayCallWhat: Record<string, string> = {
  'GET /api/v1/me': anyRole,
  'DELETE /api/v1/session': anyRole,
  'GET /api/v1/sessions': anyRole,
  'DELETE /api/v1/sessions': anyRole,
  'DELETE /api/v1/sessions/:id': anyRole,
  'GET /api/v1/documents': 'documents.view',
  'GET /api/v1/search': 'documents.view',
  'POST /api/v1/documents': 'documents.upload',
  'GET /api/v1/documents/:id': 'documents.view',
  'PATCH /api/v1/documents/:id': 'documents.edit',
  'DELETE /api/v1/documents/:id': 'documents.delete',
  'GET /api/v1/documents/:id/download': 'documents.download',
  'GET /api/v1/documents/:id/preview': 'documents.view',
  'GET /api/v1/documents/:id/text': 'documents.view',
  'POST /api/v1/documents/:id/versions': 'documents.edit',
  'GET /api/v1/documents/:id/versions': 'documents.view',
  'GET /api/v1/documents/:id/versions/:number/download': 'documents.download',
  'GET /api/v1/documents/:id/versions/:number/preview': 'documents.view',
  'GET /api/v1/documents/:id/versions/:number/text': 'documents.view',
  'GET /api/v1/documents/:id/versions/:number/thumbnail': 'documents.view',
  'POST /api/v1/documents/:id/versions/:number/restore': 'documents.edit',
  // For plugin tokens only: every person is refused it, whatever their role (`plugin_only`).
  'PUT /api/v1/documents/:id/versions/:number/plugin-text': 'documents.edit',
  'PUT /api/v1/documents/:id/tags/:tagId': 'documents.edit',
  'DELETE /api/v1/documents/:id/tags/:tagId': 'documents.edit',
  'POST /api/v1/documents/tags': 'documents.edit',
  'PUT /api/v1/documents/:id/fields/:fieldId': 'documents.edit',
  'DELETE /api/v1/documents/:id/fields/:fieldId': 'documents.edit',
  'PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId': 'documents.edit',
  'DELETE /api/v1/documents/:id/fields/:fieldId/options/:optionId': 'documents.edit',
  'GET /api/v1/trash': 'documents.delete',
  'POST /api/v1/trash/:id/restore': 'documents.delete',
  'DELETE /api/v1/trash/:id': 'trash.deleteForGood',
  'DELETE /api/v1/trash': 'trash.deleteForGood',
  'GET /api/v1/folders': 'documents.view',
  'POST /api/v1/folders': 'folders.manage',
  'PATCH /api/v1/folders/:id': 'folders.manage',
  'DELETE /api/v1/folders/:id': 'folders.delete',
  'GET /api/v1/documents/:id/access': 'documents.manageAccess',
  'PUT /api/v1/documents/:id/access/limited': 'documents.manageAccess',
  'PUT /api/v1/documents/:id/access/people/:userId': 'documents.manageAccess',
  'DELETE /api/v1/documents/:id/access/people/:userId': 'documents.manageAccess',
  'GET /api/v1/folders/:id/access': 'folders.manageAccess',
  'PUT /api/v1/folders/:id/access/limited': 'folders.manageAccess',
  'PUT /api/v1/folders/:id/access/people/:userId': 'folders.manageAccess',
  'DELETE /api/v1/folders/:id/access/people/:userId': 'folders.manageAccess',
  'GET /api/v1/tags': 'documents.view',
  'POST /api/v1/tags': 'tags.create',
  'PATCH /api/v1/tags/:id': 'tags.manage',
  'DELETE /api/v1/tags/:id': 'tags.manage',
  'GET /api/v1/fields': 'documents.view',
  'POST /api/v1/fields': 'fields.manage',
  'PATCH /api/v1/fields/:id': 'fields.manage',
  'DELETE /api/v1/fields/:id': 'fields.manage',
  'POST /api/v1/fields/:id/options': 'fields.manage',
  'PATCH /api/v1/fields/:id/options/:optionId': 'fields.manage',
  'DELETE /api/v1/fields/:id/options/:optionId': 'fields.manage',
  'GET /api/v1/uploads/limits': 'documents.view',
  'GET /api/v1/uploads/duplicates': 'documents.upload',
  'GET /api/v1/users': 'documents.view',
  'GET /api/v1/memberships': 'team.view',
  'PATCH /api/v1/memberships/:id': 'team.changeRole',
  'POST /api/v1/memberships/:id/deactivate': 'team.deactivate',
  'POST /api/v1/memberships/:id/reactivate': 'team.deactivate',
  'GET /api/v1/invites': 'team.view',
  'POST /api/v1/invites': 'team.invite',
  'POST /api/v1/invites/:id/link': 'team.invite',
  'POST /api/v1/invites/:id/resend': 'team.invite',
  'DELETE /api/v1/invites/:id': 'team.invite',
  'GET /api/v1/email': 'email.sendTest',
  'POST /api/v1/email/test': 'email.sendTest',
  'GET /api/v1/organization': 'organization.editSettings',
  'PATCH /api/v1/organization': 'organization.editSettings',
  'PUT /api/v1/organization/logo': 'organization.editSettings',
  'DELETE /api/v1/organization/logo': 'organization.editSettings',
  'GET /api/v1/organization/logo/:logoId': anyRole,
  'POST /api/v1/me/email-verification': anyRole,
  'PUT /api/v1/me/password': anyRole,
  'GET /api/v1/access-tokens': anyRole,
  'POST /api/v1/access-tokens': anyRole,
  'PATCH /api/v1/access-tokens/:id': anyRole,
  'DELETE /api/v1/access-tokens/:id': anyRole,
  'GET /api/v1/organization/access-tokens': 'accessTokens.manageAll',
  'DELETE /api/v1/organization/access-tokens': 'accessTokens.manageAll',
  'DELETE /api/v1/organization/access-tokens/:id': 'accessTokens.manageAll',
  'GET /api/v1/audit-entries': 'audit.view',
  'GET /api/v1/audit-entries/:id': 'audit.view',
  'POST /api/v1/exports': 'documents.download',
  'GET /api/v1/exports': 'documents.download',
  'GET /api/v1/exports/:id': 'documents.download',
  'GET /api/v1/exports/:id/download': 'documents.download',
  'POST /api/v1/exports/preview': 'documents.download',
  'POST /api/v1/exports/:id/cancel': 'documents.download',
  'DELETE /api/v1/exports/:id': 'documents.download',
  'GET /api/v1/plugins': 'plugins.manage',
  'GET /api/v1/plugins/:name': 'plugins.manage',
  'POST /api/v1/plugins/:name/install': 'plugins.manage',
  'POST /api/v1/plugins/:name/enable': 'plugins.manage',
  'POST /api/v1/plugins/:name/approve-scopes': 'plugins.manage',
  'POST /api/v1/plugins/:name/disable': 'plugins.manage',
  'DELETE /api/v1/plugins/:name': 'plugins.manage',
  'GET /api/v1/plugins/:name/data': 'plugins.manage',
  'DELETE /api/v1/plugins/:name/data': 'plugins.manage',
  'GET /api/v1/plugins/:name/settings': 'plugins.manage',
  'PATCH /api/v1/plugins/:name/settings': 'plugins.manage',
  'GET /api/v1/plugins/:name/runs': 'plugins.manage',
  'POST /api/v1/plugins/:name/commands/:command/run': 'plugins.manage',
  'POST /api/v1/plugins/:name/runs/:run/stop': 'plugins.manage',
  'GET /api/v1/plugins/:name/runs/:run': 'plugins.manage',
  'GET /api/v1/plugins/:name/runs/:run/failed-items/download': 'plugins.manage',
  'POST /api/v1/plugins/:name/runs/:run/retry': 'plugins.manage',
  'GET /api/v1/system/queues': 'system.view',
  'GET /api/v1/system/queues/:queue/failed': 'system.view',
  'POST /api/v1/system/queues/:queue/failed/:item/retry': 'system.view',
  'POST /api/v1/system/queues/:queue/retry-failed': 'system.view',
  // Any role may ask; the plugin-calls service checks each call's own action.
  'POST /api/v1/plugin-calls/:plugin/:call': anyRole,
  // Any role may start one; the list-actions service checks the action's own `needs`.
  'POST /api/v1/plugin-list-actions/:plugin/:action': anyRole,
  // Any role reads the runs they started themselves.
  'GET /api/v1/plugin-list-actions/:plugin/runs/:run': anyRole,
  // Any role sees the plugin UI, each entry narrowed to what its call lets through.
  'GET /api/v1/plugin-ui': anyRole,
  // Any role loads the plugin UI files the page draws with.
  'GET /api/v1/plugins/:name/ui/:file': anyRole,
  'GET /api/v1/plugins/:name/ui/:fingerprint/frame': anyRole,
};

const notAllowed = {
  type: 'about:blank',
  title: 'Forbidden',
  status: 403,
  code: 'not_allowed',
  detail: "Your role doesn't allow this.",
};

const roles = Object.keys(roleTable) as MembershipRole[];

/** An Express route as the running api holds it. */
interface RouterLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

describe('roles', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** The routes the running api answers, as `METHOD /path`. */
  let routes: string[];
  const people = {} as Record<MembershipRole, { email: string; password: string }>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people.owner = harness.owner;
    for (const role of roles.filter((role) => role !== 'owner')) {
      people[role] = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
        name: `The ${role}`,
        email: `${role}@example.com`,
      });
    }
    const express = harness.api.getHttpAdapter().getInstance() as {
      router: { stack: RouterLayer[] };
    };
    routes = express.router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map((method) => `${method.toUpperCase()} ${route.path}`)
        : [],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls `route` with an empty request, filling any `:id` with an unknown id. */
  function call(route: string, cookie = ''): Promise<Response> {
    const [method = '', path = ''] = route.split(' ');
    const filled = path.replace(/:\w+/g, '01900000-0000-7000-8000-000000000000');
    return fetch(`${harness.url}${filled}`, { method, headers: { cookie } });
  }

  it.each(roles)("tells the %s what they may do through GET /api/v1/me's can", async (role) => {
    const response = await call('GET /api/v1/me', await signIn(harness.url, people[role]));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ can: roleTable[role], membership: { role } });
  });

  it('tells the signed-in user what they may do in the sign-in answer too', async () => {
    const response = await fetch(`${harness.url}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: people.viewer.email, password: people.viewer.password }),
    });

    expect(await response.json()).toMatchObject({
      can: ['documents.view', 'documents.download'],
    });
  });

  it('labels exactly the signed-in endpoints the list names', async () => {
    const signedIn: string[] = [];
    for (const route of routes) {
      const response = await call(route);
      const body = (await response.json().catch(() => ({}))) as { code?: string };
      if (response.status === 401 && body.code === 'not_signed_in') signedIn.push(route);
    }

    expect(signedIn.sort()).toEqual(Object.keys(whoMayCallWhat).sort());
  });

  it.each(roles)('lets the %s call only the endpoints their role allows', async (role) => {
    const cookie = await signIn(harness.url, people[role]);
    // Signing out ends the session, so it goes last.
    const last = (route: string) => Number(route === 'DELETE /api/v1/session');
    const endpoints = Object.entries(whoMayCallWhat).sort(([a], [b]) => last(a) - last(b));
    for (const [route, action] of endpoints) {
      const response = await call(route, cookie);
      const body = (await response.json().catch(() => ({}))) as { code?: string };
      if (pluginOnlyRoutes.has(route)) {
        expect({ route, code: body.code }).toEqual({ route, code: 'plugin_only' });
        continue;
      }
      const answer = { route, refused: response.status === 403 && body.code === 'not_allowed' };
      const allowed = action === anyRole || roleTable[role].includes(action);

      expect(answer).toEqual({ route, refused: !allowed });
      if (!allowed) expect(body).toEqual(notAllowed);
    }
  });

  it("refuses a Viewer's upload with 403 not_allowed before storing anything", async () => {
    await harness.reset();
    const { body, contentType } = multipart([filePart('Lease.pdf', realPdf(100))]);

    const response = await fetch(`${harness.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie: await signIn(harness.url, people.viewer), 'content-type': contentType },
      body,
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(notAllowed);
    expect(await harness.storedKeys()).toEqual([]);
    expect(await harness.tempFiles()).toEqual([]);
    expect(await harness.sql('select id from documents')).toEqual([]);
  });

  it("refuses a Viewer's edit with 403 not_allowed and leaves the title unchanged", async () => {
    await harness.reset();
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const [before] = await harness.sql('select title from documents');

    const response = await fetch(`${harness.url}/api/v1/documents/${String(id)}`, {
      method: 'PATCH',
      headers: {
        cookie: await signIn(harness.url, people.viewer),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ title: 'Renamed by a Viewer' }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(notAllowed);
    expect(await harness.sql('select title from documents')).toEqual([before]);
  });

  it("refuses a Viewer's move to the trash with 403 not_allowed and leaves the document in use", async () => {
    await harness.reset();
    // The per-role loop signed the harness's owner session out, so the owner signs in again.
    const { body, contentType } = multipart([filePart('Lease.pdf', realPdf(100))]);
    const upload = await harness.post(body, {
      cookie: await signIn(harness.url, people.owner),
      'content-type': contentType,
    });
    const id = String(upload.body.id);

    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'DELETE',
      headers: { cookie: await signIn(harness.url, people.viewer) },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(notAllowed);
    expect(await harness.sql('select deleted_at from documents')).toEqual([{ deleted_at: null }]);
    expect(await harness.storedKeys()).toHaveLength(1);
  });

  it("refuses a Member's delete for good and empty the trash with 403 not_allowed and keeps the trash", async () => {
    await harness.reset();
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');
    const cookie = await signIn(harness.url, people.member);

    for (const path of [`/api/v1/trash/${id}`, '/api/v1/trash']) {
      const response = await fetch(`${harness.url}${path}`, {
        method: 'DELETE',
        headers: { cookie },
      });

      expect({ status: response.status, body: await response.json() }).toEqual({
        status: 403,
        body: notAllowed,
      });
    }
    expect(await harness.sql('select id::text from documents')).toEqual([{ id }]);
  });
});
