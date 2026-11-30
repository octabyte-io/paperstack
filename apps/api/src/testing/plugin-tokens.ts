import type { INestApplication } from '@nestjs/common';
import { PluginTokens } from '../plugins/plugin-tokens.js';
import { scopes as allScopes, type Scope } from '../roles/scopes.js';
import { queryTestDatabase } from './postgres.js';

/** The parts of a test api a plugin token is made on. */
interface OnApi {
  api: INestApplication;
  databaseUrl: string;
  owner: { organizationId: string; userId: string };
}

/**
 * Installs plugin `name` (version `version`) turned on in the owner's organization straight in the
 * database, its approval set to `scopes` (every scope unless given), unless it is installed there
 * already; then makes it a plugin token the way the worker does, and answers the token.
 */
export async function addPluginToken(
  on: OnApi,
  {
    name = 'robot',
    version = '1.0.0',
    scopes = allScopes,
  }: { name?: string; version?: string; scopes?: readonly Scope[] } = {},
): Promise<string> {
  const { organizationId, userId } = on.owner;
  await queryTestDatabase(
    on.databaseUrl,
    `insert into installed_plugins (organization_id, name, version, enabled, installed_by,
                                    switched_by, switched_at, approved_scopes, approved_by, approved_at)
     values ($1, $2, $3, true, $4, $4, now(), $5, $4, now())
     on conflict (organization_id, name) do nothing`,
    [organizationId, name, version, userId, scopes],
  );
  return on.api.get(PluginTokens).make(organizationId, name);
}

/** Sets the approved scopes of plugin `name` in organization `organizationId` to `scopes`. */
export async function approveScopes(
  databaseUrl: string,
  organizationId: string,
  name: string,
  scopes: readonly Scope[],
): Promise<void> {
  await queryTestDatabase(
    databaseUrl,
    'update installed_plugins set approved_scopes = $3 where organization_id = $1 and name = $2',
    [organizationId, name, scopes],
  );
}
