import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scopes, type Scope } from '../roles/scopes.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const anyToken = 'open to any token';
const personOnly = 'open to any access token, never to a plugin';
const internal = 'internal';
/** Only a plugin token holding `documents:write` may call it; anyone else gets `plugin_only`. */
const pluginOnly = 'documents:write, for plugin tokens only';
/** An access token needs `documents:read`; a plugin token is refused whatever it holds. */
const readingPersonOnly = 'documents:read, never to a plugin';

/** Every signed-in endpoint and what an access token needs to call it, written by hand. */
const scopeList: Record<
  string,
  | Scope
  | typeof anyToken
  | typeof personOnly
  | typeof internal
  | typeof pluginOnly
  | typeof readingPersonOnly
> = {
  'GET /api/v1/me': personOnly,
  'GET /api/v1/organization/logo/:logoId': anyToken,
  'DELETE /api/v1/session': internal,
  'GET /api/v1/sessions': internal,
  'DELETE /api/v1/sessions': internal,
  'DELETE /api/v1/sessions/:id': internal,
  'POST /api/v1/me/email-verification': internal,
  'PUT /api/v1/me/password': internal,
  'GET /api/v1/access-tokens': internal,
  'POST /api/v1/access-tokens': internal,
  'PATCH /api/v1/access-tokens/:id': internal,
  'DELETE /api/v1/access-tokens/:id': internal,
  'GET /api/v1/organization/access-tokens': internal,
  'DELETE /api/v1/organization/access-tokens': internal,
  'DELETE /api/v1/organization/access-tokens/:id': internal,
  'GET /api/v1/plugins': internal,
  'GET /api/v1/plugins/:name': internal,
  'POST /api/v1/plugins/:name/install': internal,
  'POST /api/v1/plugins/:name/enable': internal,
  'POST /api/v1/plugins/:name/approve-scopes': internal,
  'POST /api/v1/plugins/:name/disable': internal,
  'DELETE /api/v1/plugins/:name': internal,
  'GET /api/v1/plugins/:name/data': internal,
  'DELETE /api/v1/plugins/:name/data': internal,
  'GET /api/v1/plugins/:name/settings': internal,
  'PATCH /api/v1/plugins/:name/settings': internal,
  'GET /api/v1/plugins/:name/runs': internal,
  'POST /api/v1/plugins/:name/commands/:command/run': internal,
  'POST /api/v1/plugins/:name/runs/:run/stop': internal,
  'GET /api/v1/plugins/:name/runs/:run': internal,
  'GET /api/v1/plugins/:name/runs/:run/failed-items/download': internal,
  'POST /api/v1/plugins/:name/runs/:run/retry': internal,
  // A plugin call is a person pressing a plugin's button: signed-in web sessions only.
  'POST /api/v1/plugin-calls/:plugin/:call': internal,
  'POST /api/v1/plugin-list-actions/:plugin/:action': internal,
  'GET /api/v1/plugin-list-actions/:plugin/runs/:run': internal,
  // Plugin buttons and sections are drawn for the person looking: signed-in web sessions only.
  'GET /api/v1/plugin-ui': internal,
  'GET /api/v1/plugins/:name/ui/:file': internal,
  'GET /api/v1/plugins/:name/ui/:fingerprint/frame': internal,
  // Settings → System is a browser-only tool for the Owner and Admins.
  'GET /api/v1/system/queues': internal,
  'GET /api/v1/system/queues/:queue/failed': internal,
  'POST /api/v1/system/queues/:queue/failed/:item/retry': internal,
  'POST /api/v1/system/queues/:queue/retry-failed': internal,
  'GET /api/v1/documents': 'documents:read',
  'GET /api/v1/search': 'documents:read',
  'POST /api/v1/documents': 'documents:write',
  'GET /api/v1/documents/:id': 'documents:read',
  'PATCH /api/v1/documents/:id': 'documents:write',
  'DELETE /api/v1/documents/:id': 'documents:write',
  'GET /api/v1/documents/:id/download': 'documents:read',
  'GET /api/v1/documents/:id/preview': 'documents:read',
  'GET /api/v1/documents/:id/text': 'documents:read',
  'POST /api/v1/documents/:id/versions': 'documents:write',
  'GET /api/v1/documents/:id/versions': 'documents:read',
  'GET /api/v1/documents/:id/versions/:number/download': 'documents:read',
  'GET /api/v1/documents/:id/versions/:number/preview': 'documents:read',
  'GET /api/v1/documents/:id/versions/:number/text': 'documents:read',
  'GET /api/v1/documents/:id/versions/:number/thumbnail': 'documents:read',
  'POST /api/v1/documents/:id/versions/:number/restore': 'documents:write',
  'PUT /api/v1/documents/:id/versions/:number/plugin-text': pluginOnly,
  'PUT /api/v1/documents/:id/tags/:tagId': 'documents:write',
  'DELETE /api/v1/documents/:id/tags/:tagId': 'documents:write',
  'POST /api/v1/documents/tags': 'documents:write',
  'PUT /api/v1/documents/:id/fields/:fieldId': 'documents:write',
  'DELETE /api/v1/documents/:id/fields/:fieldId': 'documents:write',
  'PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId': 'documents:write',
  'DELETE /api/v1/documents/:id/fields/:fieldId/options/:optionId': 'documents:write',
  'GET /api/v1/trash': 'documents:write',
  'POST /api/v1/trash/:id/restore': 'documents:write',
  'DELETE /api/v1/trash/:id': 'trash:delete',
  'DELETE /api/v1/trash': 'trash:delete',
  'GET /api/v1/folders': 'documents:read',
  'POST /api/v1/folders': 'folders:write',
  'PATCH /api/v1/folders/:id': 'folders:write',
  'DELETE /api/v1/folders/:id': 'folders:write',
  'GET /api/v1/documents/:id/access': 'access:write',
  'PUT /api/v1/documents/:id/access/limited': 'access:write',
  'PUT /api/v1/documents/:id/access/people/:userId': 'access:write',
  'DELETE /api/v1/documents/:id/access/people/:userId': 'access:write',
  'GET /api/v1/folders/:id/access': 'access:write',
  'PUT /api/v1/folders/:id/access/limited': 'access:write',
  'PUT /api/v1/folders/:id/access/people/:userId': 'access:write',
  'DELETE /api/v1/folders/:id/access/people/:userId': 'access:write',
  'GET /api/v1/tags': 'documents:read',
  'POST /api/v1/tags': 'tags:write',
  'PATCH /api/v1/tags/:id': 'tags:write',
  'DELETE /api/v1/tags/:id': 'tags:write',
  'GET /api/v1/fields': 'documents:read',
  'POST /api/v1/fields': 'fields:write',
  'PATCH /api/v1/fields/:id': 'fields:write',
  'DELETE /api/v1/fields/:id': 'fields:write',
  'POST /api/v1/fields/:id/options': 'fields:write',
  'PATCH /api/v1/fields/:id/options/:optionId': 'fields:write',
  'DELETE /api/v1/fields/:id/options/:optionId': 'fields:write',
  'GET /api/v1/uploads/limits': 'documents:read',
  'GET /api/v1/uploads/duplicates': 'documents:write',
  'GET /api/v1/users': 'documents:read',
  'GET /api/v1/memberships': 'team:read',
  'PATCH /api/v1/memberships/:id': internal,
  'POST /api/v1/memberships/:id/deactivate': internal,
  'POST /api/v1/memberships/:id/reactivate': internal,
  'GET /api/v1/invites': 'team:read',
  'POST /api/v1/invites': internal,
  'POST /api/v1/invites/:id/link': internal,
  'POST /api/v1/invites/:id/resend': internal,
  'DELETE /api/v1/invites/:id': internal,
  'GET /api/v1/email': internal,
  'POST /api/v1/email/test': internal,
  'GET /api/v1/organization': internal,
  'PATCH /api/v1/organization': internal,
  'PUT /api/v1/organization/logo': internal,
  'DELETE /api/v1/organization/logo': internal,
  'GET /api/v1/audit-entries': 'audit:read',
  'GET /api/v1/audit-entries/:id': 'audit:read',
  'POST /api/v1/exports': readingPersonOnly,
  'GET /api/v1/exports': readingPersonOnly,
  'GET /api/v1/exports/:id': readingPersonOnly,
  'GET /api/v1/exports/:id/download': readingPersonOnly,
  'POST /api/v1/exports/preview': readingPersonOnly,
  'POST /api/v1/exports/:id/cancel': readingPersonOnly,
  'DELETE /api/v1/exports/:id': readingPersonOnly,
};

const tokenKinds = ['access', 'plugin'] as const;
type TokenKind = (typeof tokenKinds)[number];

/**
 * Every scope but `scope`, and none that covers it: as every `*:write` scope and `trash:delete`
 * also give `documents:read`, a token lacking that holds only the two reading scopes left.
 */
const allBut = (scope: Scope): Scope[] =>
  scope === 'documents:read'
    ? ['team:read', 'audit:read']
    : scopes.filter((other) => other !== scope);

/** An Express route as the running api holds it. */
interface RouterLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/** What a route answers a token: status, `WWW-Authenticate` and the problem code, if any. */
interface Answer {
  status: number;
  wwwAuthenticate: string | null;
  body: { code?: string; detail?: string };
}

describe('the scope walk', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** The routes the running api answers, as `METHOD /path`. */
  let routes: string[];
  /** The Owner's access tokens and plugin tokens, by kind and the scopes they hold. */
  const tokens = new Map<string, string>();

  beforeAll(async () => {
    harness = await startUploadHarness();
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

  /**
   * An access token of the Owner (who may do everything) holding exactly `held`; or, as `kind`
   * `plugin`, a token of a plugin of the Owner's whose approval is exactly `held`.
   */
  async function tokenHolding(held: readonly Scope[], kind: TokenKind = 'access'): Promise<string> {
    const key = `${kind} ${held.join(' ')}`;
    const known = tokens.get(key);
    if (known) return known;
    const number = String(tokens.size + 1);
    const token =
      kind === 'access'
        ? (
            await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
              name: `Script ${number}`,
              scopes: held,
            })
          ).token
        : await addPluginToken(harness, { name: `robot-${number}`, scopes: held });
    tokens.set(key, token);
    return token;
  }

  /** Calls `route` with an empty request and `headers`, filling any `:id` with an unknown id. */
  async function call(route: string, headers: Record<string, string> = {}): Promise<Answer> {
    const [method = '', path = ''] = route.split(' ');
    const filled = path.replace(/:\w+/g, '01900000-0000-7000-8000-000000000000');
    const response = await fetch(`${harness.url}${filled}`, { method, headers });
    return {
      status: response.status,
      wwwAuthenticate: response.headers.get('www-authenticate'),
      body: (await response.json().catch(() => ({}))) as Answer['body'],
    };
  }

  it('lists exactly the signed-in endpoints', async () => {
    const signedIn: string[] = [];
    for (const route of routes) {
      const answer = await call(route);
      if (answer.status === 401 && answer.body.code === 'not_signed_in') signedIn.push(route);
    }

    expect(signedIn.sort()).toEqual(Object.keys(scopeList).sort());
  });

  const scoped = Object.entries(scopeList).filter(
    (entry): entry is [string, Scope] =>
      entry[1] !== anyToken &&
      entry[1] !== personOnly &&
      entry[1] !== internal &&
      entry[1] !== pluginOnly &&
      entry[1] !== readingPersonOnly,
  );
  const routesThat = (...kinds: (typeof scopeList)[string][]) =>
    Object.entries(scopeList).flatMap(([route, kind]) => (kinds.includes(kind) ? [route] : []));

  /** Each scoped route with its scope, once for each kind of token. */
  const scopedByKind = tokenKinds.flatMap((kind) =>
    scoped.map(([route, scope]) => [kind, route, scope] as const),
  );

  it.each(scopedByKind)(
    'refuses a %s token %s without %s, naming it',
    async (kind, route, scope) => {
      const answer = await call(route, bearer(await tokenHolding(allBut(scope), kind)));

      expect(answer).toEqual({
        status: 403,
        wwwAuthenticate: `Bearer realm="paperstack", error="insufficient_scope", scope="${scope}"`,
        body: {
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'insufficient_scope',
          detail: `This access token doesn't have the \`${scope}\` scope.`,
        },
      });
    },
  );

  /** Whether an answer turned the token away, or refused it for its scopes or as internal. */
  const tokenRefusal = (answer: Answer) =>
    answer.status === 401 ||
    (answer.status === 403 &&
      ['insufficient_scope', 'not_for_access_tokens', 'not_for_plugins'].includes(
        answer.body.code ?? '',
      ));

  it.each(scopedByKind)(
    'lets a %s token %s past the scope check with %s alone',
    async (kind, route, scope) => {
      const answer = await call(route, bearer(await tokenHolding([scope], kind)));

      expect({ route, refused: tokenRefusal(answer) }).toEqual({ route, refused: false });
    },
  );

  it.each(routesThat(anyToken, personOnly))('lets any token call %s', async (route) => {
    const answer = await call(route, bearer(await tokenHolding(['audit:read'])));

    expect({ route, refused: tokenRefusal(answer) }).toEqual({ route, refused: false });
  });

  it.each(routesThat(internal))(
    'refuses %s to a token holding all nine scopes, as internal',
    async (route) => {
      const answer = await call(route, bearer(await tokenHolding(scopes)));

      expect(answer).toEqual({
        status: 403,
        wwwAuthenticate: null,
        body: {
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'not_for_access_tokens',
          detail:
            "This can't be done with an access token. Sign in to PaperStack in a browser to do it.",
        },
      });
    },
  );

  it.each(routesThat(internal))(
    'refuses %s to a token holding one scope as internal, before any scope check',
    async (route) => {
      const answer = await call(route, bearer(await tokenHolding(['audit:read'])));

      expect({ route, status: answer.status, code: answer.body.code }).toEqual({
        route,
        status: 403,
        code: 'not_for_access_tokens',
      });
    },
  );

  it.each([
    'documents:write',
    'folders:write',
    'tags:write',
    'fields:write',
    'access:write',
    'trash:delete',
  ] as const)('lets %s read documents too, as documents:read does', async (scope) => {
    const answer = await call('GET /api/v1/documents', bearer(await tokenHolding([scope])));

    expect(answer.status).toBe(200);
  });

  it.each(routesThat(anyToken))('lets a plugin token call %s', async (route) => {
    const answer = await call(route, bearer(await tokenHolding(['audit:read'], 'plugin')));

    expect({ route, refused: tokenRefusal(answer) }).toEqual({ route, refused: false });
  });

  it.each(routesThat(internal, personOnly, readingPersonOnly))(
    'refuses %s to a plugin token holding all nine scopes, as not for plugins',
    async (route) => {
      const answer = await call(route, bearer(await tokenHolding(scopes, 'plugin')));

      expect(answer).toEqual({
        status: 403,
        wwwAuthenticate: null,
        body: {
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'not_for_plugins',
          detail: "A plugin can't do this. It is only for people.",
        },
      });
    },
  );

  it.each(routesThat(readingPersonOnly))(
    'refuses %s to an access token without documents:read, naming it, and lets one with it alone past the scope check',
    async (route) => {
      const without = await call(route, bearer(await tokenHolding(allBut('documents:read'))));
      const holding = await call(route, bearer(await tokenHolding(['documents:read'])));

      expect({ status: without.status, code: without.body.code }).toEqual({
        status: 403,
        code: 'insufficient_scope',
      });
      expect(tokenRefusal(holding)).toBe(false);
    },
  );

  it.each(routesThat(pluginOnly))(
    'refuses %s to a plugin token without documents:write, naming it, and lets one with it alone past the scope check',
    async (route) => {
      const without = await call(
        route,
        bearer(await tokenHolding(allBut('documents:write'), 'plugin')),
      );
      const holding = await call(route, bearer(await tokenHolding(['documents:write'], 'plugin')));

      expect({ status: without.status, code: without.body.code }).toEqual({
        status: 403,
        code: 'insufficient_scope',
      });
      expect(tokenRefusal(holding)).toBe(false);
    },
  );

  it.each(routesThat(pluginOnly))(
    'refuses %s to an access token as for plugins only, holding all nine scopes or one',
    async (route) => {
      for (const held of [scopes, ['audit:read'] as const]) {
        const answer = await call(route, bearer(await tokenHolding(held)));

        expect({ route, status: answer.status, code: answer.body.code }).toEqual({
          route,
          status: 403,
          code: 'plugin_only',
        });
      }
    },
  );

  it.each(routesThat(internal, personOnly, readingPersonOnly))(
    'refuses %s to a plugin token approved for no scope as not for plugins, before any scope check',
    async (route) => {
      const answer = await call(route, bearer(await tokenHolding([], 'plugin')));

      expect({ route, status: answer.status, code: answer.body.code }).toEqual({
        route,
        status: 403,
        code: 'not_for_plugins',
      });
    },
  );
});
