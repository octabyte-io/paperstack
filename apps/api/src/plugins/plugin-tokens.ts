import { Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { kindOfToken, makePluginToken } from '../access-tokens/token-format.js';
import { Clock } from '../clock/clock.js';
import { Database, type Queryable } from '../database/database.js';
import { linkHash } from '../database/link-token.js';
import { installedPlugins, pluginTokens, users } from '../database/schema/index.js';
import { type Scope, scopesAmong } from '../roles/scopes.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { PluginCatalogue } from './plugin-catalogue.js';

/** How long a plugin token works once made (ADR 0072). */
export const pluginTokenLifetimeMs = 60 * 60 * 1000;

/**
 * The membership id a plugin's call names: one no membership has, so nothing looked up by a
 * person's membership (a folder or document naming them) ever reaches a plugin.
 */
const noMembership = '00000000-0000-0000-0000-000000000000';

/** A working plugin token: who the call is, as the guard hands it on, and the scopes approved now. */
export interface FoundPluginToken {
  signedIn: Pick<SignedInContext, 'user' | 'membership' | 'plugin'>;
  scopes: Scope[];
}

/** An installed plugin a working token belongs to, as asked whether it is held off. */
export interface TokenPlugin {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly enabled: boolean;
}

/**
 * Plugin tokens (ADR 0072): the worker makes one for a plugin in an organization, and the
 * signed-in guard finds who a call with one is. Only a token's hash is kept; the token itself is
 * never stored, logged or put in an audit entry.
 */
@Injectable()
export class PluginTokens {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly catalogue: PluginCatalogue,
  ) {}

  /** Whether a plugin is held off right now; none is until {@link refuseHeldOff} says how to tell. */
  private heldOff: (plugin: TokenPlugin) => Promise<boolean> = () => Promise.resolve(false);

  /**
   * Has {@link find} turn away the token of a plugin that `heldOff` says is held off right now
   * (ADR 0077): a hold worked out live, such as "Needs <plugin>" (ADR 0112), stops its tokens
   * working at once, and they work again once it is lifted, since nothing is saved for it.
   */
  refuseHeldOff(heldOff: (plugin: TokenPlugin) => Promise<boolean>): void {
    this.heldOff = heldOff;
  }

  /**
   * A new plugin token for plugin `name` installed in organization `organizationId`, working for
   * one hour from now. Throws when the plugin isn't installed there, or is off.
   */
  async make(organizationId: string, name: string): Promise<string> {
    const [installed] = await this.database.db
      .select({ id: installedPlugins.id, enabled: installedPlugins.enabled })
      .from(installedPlugins)
      .where(
        and(eq(installedPlugins.organizationId, organizationId), eq(installedPlugins.name, name)),
      );
    if (!installed) throw new Error(`The plugin ${name} isn't installed in that organization`);
    if (!installed.enabled) throw new Error(`The plugin ${name} is off in that organization`);
    const token = makePluginToken();
    const now = this.clock.now();
    await this.database.db.insert(pluginTokens).values({
      installedPluginId: installed.id,
      tokenHash: linkHash(token),
      createdAt: now,
      expiresAt: new Date(now.getTime() + pluginTokenLifetimeMs),
    });
    return token;
  }

  /**
   * Ends every working token of the installed plugins `installedPluginIds` at once, within `tx`
   * (the switch's own transaction), for good.
   */
  async end(tx: Queryable, installedPluginIds: readonly string[]): Promise<void> {
    if (installedPluginIds.length === 0) return;
    await tx
      .update(pluginTokens)
      .set({ endedAt: this.clock.now() })
      .where(
        and(
          inArray(pluginTokens.installedPluginId, installedPluginIds),
          isNull(pluginTokens.endedAt),
        ),
      );
  }

  /**
   * The plugin the working token `token` belongs to, or nothing: one without a plugin token's
   * format is turned away without any lookup; otherwise one lookup by its hash also requires it
   * not expired, not ended and its plugin on (so a token made just as the plugin went off never
   * works either), and its plugin not held off now (see {@link refuseHeldOff}). The scopes are the
   * plugin's approval as it is now, never a copy kept with the token.
   */
  async find(token: string): Promise<FoundPluginToken | undefined> {
    if (kindOfToken(token) !== 'plugin') return undefined;
    const [found] = await this.database.db
      .select({
        id: installedPlugins.id,
        name: installedPlugins.name,
        version: installedPlugins.version,
        organizationId: installedPlugins.organizationId,
        scopes: installedPlugins.approvedScopes,
        installer: {
          id: users.id,
          name: users.name,
          email: users.email,
          emailVerified: sql<boolean>`${users.verifiedAt} is not null`,
        },
      })
      .from(pluginTokens)
      .innerJoin(installedPlugins, eq(installedPlugins.id, pluginTokens.installedPluginId))
      .innerJoin(users, eq(users.id, installedPlugins.installedBy))
      .where(
        and(
          eq(pluginTokens.tokenHash, linkHash(token)),
          gt(pluginTokens.expiresAt, this.clock.now()),
          isNull(pluginTokens.endedAt),
          eq(installedPlugins.enabled, true),
        ),
      )
      .limit(1);
    if (!found) return undefined;
    const { id, name, version, organizationId, installer } = found;
    if (await this.heldOff({ id, organizationId, name, enabled: true })) return undefined;
    const displayName = this.catalogue.find(name)?.manifest.displayName ?? name;
    return {
      signedIn: {
        user: installer,
        membership: { id: noMembership, organizationId, role: 'viewer' },
        plugin: { name, displayName, version },
      },
      scopes: scopesAmong(found.scopes),
    };
  }
}
