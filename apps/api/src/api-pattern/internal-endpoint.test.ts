import type { INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { InternalEndpoint, internalReasonOf } from './internal-endpoint.js';
import { RouteList } from './routes.js';

/**
 * Every internal endpoint, written out by hand: a route is added here only on purpose, together
 * with its marker, so nothing is hidden from access tokens and the API docs by accident.
 */
const approvedInternalRoutes = [
  // Signed-out steps a person takes in a browser.
  'GET /api/docs',
  'GET /api/docs/:file',
  'GET /api/health',
  'GET /api/ready',
  'GET /api/third-party-notices.txt',
  'GET /api/v1/openapi.json',
  'GET /api/v1/setup',
  'POST /api/v1/setup',
  'POST /api/v1/setup/from-server',
  'POST /api/v1/session',
  'POST /api/v1/invites/lookup',
  'POST /api/v1/invites/accept',
  'POST /api/v1/password-resets',
  'POST /api/v1/password-resets/lookup',
  'POST /api/v1/password-resets/complete',
  'POST /api/v1/email-verification/confirm',
  // Signed-in steps only the web app takes.
  'DELETE /api/v1/session',
  'GET /api/v1/sessions',
  'DELETE /api/v1/sessions/:id',
  'DELETE /api/v1/sessions',
  'PUT /api/v1/me/password',
  'POST /api/v1/me/email-verification',
  'POST /api/v1/invites',
  'POST /api/v1/invites/:id/resend',
  'POST /api/v1/invites/:id/link',
  'DELETE /api/v1/invites/:id',
  'PATCH /api/v1/memberships/:id',
  'POST /api/v1/memberships/:id/deactivate',
  'POST /api/v1/memberships/:id/reactivate',
  'GET /api/v1/organization',
  'PATCH /api/v1/organization',
  'PUT /api/v1/organization/logo',
  'DELETE /api/v1/organization/logo',
  'GET /api/v1/email',
  'POST /api/v1/email/test',
  'GET /api/v1/access-tokens',
  'POST /api/v1/access-tokens',
  'PATCH /api/v1/access-tokens/:id',
  'DELETE /api/v1/access-tokens/:id',
  'GET /api/v1/organization/access-tokens',
  'DELETE /api/v1/organization/access-tokens',
  'DELETE /api/v1/organization/access-tokens/:id',
  'GET /api/v1/plugins',
  'GET /api/v1/plugins/:name',
  'POST /api/v1/plugins/:name/install',
  'POST /api/v1/plugins/:name/enable',
  'POST /api/v1/plugins/:name/approve-scopes',
  'POST /api/v1/plugins/:name/disable',
  'DELETE /api/v1/plugins/:name',
  'GET /api/v1/plugins/:name/data',
  'DELETE /api/v1/plugins/:name/data',
  'GET /api/v1/plugins/:name/settings',
  'PATCH /api/v1/plugins/:name/settings',
  'GET /api/v1/plugins/:name/runs',
  'POST /api/v1/plugins/:name/commands/:command/run',
  'POST /api/v1/plugins/:name/runs/:run/stop',
  'GET /api/v1/plugins/:name/runs/:run',
  'GET /api/v1/plugins/:name/runs/:run/failed-items/download',
  'POST /api/v1/plugins/:name/runs/:run/retry',
  'POST /api/v1/plugin-calls/:plugin/:call',
  'POST /api/v1/plugin-list-actions/:plugin/:action',
  'GET /api/v1/plugin-list-actions/:plugin/runs/:run',
  'GET /api/v1/plugin-ui',
  'GET /api/v1/plugins/:name/ui/:file',
  'GET /api/v1/plugins/:name/ui/:fingerprint/frame',
  'GET /api/v1/system/queues',
  'GET /api/v1/system/queues/:queue/failed',
  'POST /api/v1/system/queues/:queue/failed/:item/retry',
  'POST /api/v1/system/queues/:queue/retry-failed',
];

/** Public routes the walk must find unmarked, so a broken walk can't pass by finding nothing. */
const namedPublicRoutes = [
  'GET /api/v1/me',
  'GET /api/v1/organization/logo/:logoId',
  'GET /api/v1/invites',
  'GET /api/v1/memberships',
  'GET /api/v1/documents',
  'POST /api/v1/documents',
  'GET /api/v1/folders',
  'GET /api/v1/tags',
  'GET /api/v1/fields',
  'GET /api/v1/trash',
  'GET /api/v1/audit-entries',
];

describe('internal endpoints', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  const walk = () => {
    const reflector = api.get(Reflector);
    return api
      .get(RouteList)
      .all()
      .map(({ route, targets }) => ({ route, reason: internalReasonOf(reflector, targets) }));
  };

  it('are exactly the approved routes, each with a one-line reason', () => {
    const routes = walk();
    const marked = routes.filter(({ reason }) => reason !== undefined);

    // Named one by one, so a failure says which route is marked but not approved, or the reverse.
    const markedNotApproved = marked
      .map(({ route }) => route)
      .filter((route) => !approvedInternalRoutes.includes(route));
    const approvedNotMarked = approvedInternalRoutes.filter(
      (route) => !marked.some((found) => found.route === route),
    );
    expect({ markedNotApproved, approvedNotMarked }).toEqual({
      markedNotApproved: [],
      approvedNotMarked: [],
    });
    for (const { reason } of marked) expect(reason).toMatch(/^[^\n]+$/);
  });

  it('leave everything else public', () => {
    const publicRoutes = walk()
      .filter(({ reason }) => reason === undefined)
      .map(({ route }) => route);

    expect(publicRoutes).toEqual(expect.arrayContaining(namedPublicRoutes));
  });

  it('need a one-line reason', () => {
    expect(() => InternalEndpoint('')).toThrow('An internal endpoint needs a one-line reason');
    expect(() => InternalEndpoint('two\nlines')).toThrow(
      'An internal endpoint needs a one-line reason',
    );
  });
});
