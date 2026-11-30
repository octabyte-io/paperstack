import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { HttpAdapterHost, Reflector } from '@nestjs/core';
import { pluginScreenHeader } from '@paperstack/limits';
import {
  type BearerHeader,
  insufficientScope,
  invalidRequest,
  invalidToken,
  notForAccessTokens,
  notForPlugins,
  readBearer,
} from '../access-tokens/bearer-header.js';
import { AccessTokenFinder } from '../access-tokens/token-finder.js';
import { kindOfToken } from '../access-tokens/token-format.js';
import { endpointIdOf } from '../api-pattern/endpoint.js';
import { internalReasonOf } from '../api-pattern/internal-endpoint.js';
import { refusesPlugins } from '../api-pattern/not-for-plugins.js';
import { onlyForPlugins, pluginOnly } from '../api-pattern/plugin-only.js';
import { ProblemException } from '../api-pattern/problem.js';
import type { Route } from '../api-pattern/routes.js';
import {
  type CameThrough,
  FloodLimit,
  floodCountKey,
  notFloodLimitedKey,
  type UserCount,
} from '../flood-limit/flood-limit.js';
import { DoorCallers } from '../local-door/door-callers.js';
import { actingHeader, cameThroughDoor } from '../local-door/local-door.js';
import {
  PluginScreens,
  pluginLacksScope,
  pluginNotEnabled,
  type ScreenPlugin,
} from '../plugins/plugin-screens.js';
import { PluginTokens } from '../plugins/plugin-tokens.js';
import { type Action, anyRoleKey, checkRoleHolds, needsKey } from '../roles/actions.js';
import { type Scope, scopeOf, scopesCover } from '../roles/scopes.js';
import { type SignInRequest, SessionCookie } from './session-cookie.js';
import { SessionsService } from './sessions.service.js';
import {
  attachSignedIn,
  isPublicKey,
  type RequestOrigin,
  requestOrigin,
  type SignedInContext,
} from './signed-in.js';

const notSignedIn = () =>
  new ProblemException(HttpStatus.UNAUTHORIZED, 'not_signed_in', 'Sign in to continue.');

/** A request the guard reads: the cookie, where it comes from, and its raw headers. */
type GuardedRequest = SignInRequest & { rawHeaders: string[] };

/**
 * Who is calling, before where the request comes from is added; with a token, its scopes; through
 * a plugin screen, that plugin with its approved scopes (`signedIn.throughPlugin` names it too).
 */
interface Caller {
  signedIn: Omit<SignedInContext, 'origin'>;
  scopes?: readonly Scope[];
  screen?: ScreenPlugin;
}

/**
 * What a person's call came through, for their flood count: a token, a plugin screen (the plugin
 * header with their session, counted so before the plugin is looked up), or their browser.
 */
const cameThrough = (request: GuardedRequest, caller: Caller): CameThrough => {
  if (caller.scopes) return 'token';
  return (request.headers as Record<string, unknown>)[pluginScreenHeader] === undefined
    ? 'browser'
    : 'screen';
};

/**
 * A request through the local-only door (ADR 0087), known by the listener it arrived on, is let
 * in only to the door's fixed list, public endpoints included, and its caller is the one
 * `DoorCallers` names (for a change, the person its `paperstack-as` header names, ADR 0089; for
 * first-run setup, nobody); its
 * cookie and other headers are never read, and it isn't flood limited.
 *
 * Otherwise, locks every endpoint not marked `@Public()`, which ignores both the cookie and the
 * `Authorization` header. Anywhere else the caller comes in one of two ways:
 *
 * - With a token (`Authorization: Bearer`, see `readBearer`): a broken header gets
 *   `400 invalid_request`, a token that isn't working `401 invalid_token`, the same for every
 *   reason. Its start says its kind: `pst_` an access token, `psp_` a plugin token (ADR 0072),
 *   anything else is refused without a lookup. The cookie is then never read, extended or cleared.
 *   An internal endpoint answers `403 not_for_access_tokens`; otherwise the token must hold the
 *   scope of the action the endpoint's `@Needs()` names, or gets `403 insufficient_scope` (an
 *   `@AnyRole()` endpoint is open to any token). A plugin token's scopes are its plugin's approval
 *   as it is now, and its only limit: no role is checked for a plugin.
 * - Otherwise with a live session and a membership, or gets `401 not_signed_in` (and a refused
 *   cookie is cleared). When the visit extends the session, the cookie is sent again with its new
 *   lifetime. With the `paperstack-plugin` header too, it comes from that plugin's screen (ADR
 *   0091): the plugin, looked up fresh, must be installed, on and running in the person's
 *   organization, or the call gets `403 plugin_not_enabled`, the same for every reason; it is then
 *   refused what a plugin token would be (`403 not_for_plugins`, or `403 insufficient_scope` for a
 *   scope the plugin's approval lacks) as well as what the person's role doesn't hold, and Sight
 *   shows it only what both the person and the plugin may see. The header is ignored with a token.
 *
 * Then, unless the endpoint is marked `@AnyRole()`, the caller's role (read fresh) must hold the
 * action its `@Needs()` names, or gets `403 not_allowed`. Being a guard, this runs before any
 * interceptor or pipe: a refused upload is never streamed, a refused input never validated. What
 * passes is never cached.
 * It also applies the flood limit, once it knows who is calling and before any brake guard: a
 * public endpoint, or a locked one called with no live session or working token (before its
 * refusal), is counted per IP; anyone known is counted per user, never per IP, their tokens and
 * their plugin screens each apart from their browser; a plugin is counted per plugin in its
 * organization, apart from every person.
 */
@Injectable()
export class SignedInGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    private readonly tokens: AccessTokenFinder,
    private readonly pluginTokens: PluginTokens,
    private readonly pluginScreens: PluginScreens,
    private readonly cookie: SessionCookie,
    private readonly adapterHost: HttpAdapterHost,
    private readonly floodLimit: FloodLimit,
    private readonly doorCallers: DoorCallers,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets: Route['targets'] = [context.getHandler(), context.getClass()];
    const http = context.switchToHttp();
    const request = http.getRequest<GuardedRequest>();
    const response = http.getResponse<unknown>();
    if (cameThroughDoor(request)) {
      const operation = endpointIdOf(this.reflector, context.getHandler());
      const needs = this.reflector.getAllAndOverride<Action | undefined>(needsKey, targets);
      const as = (request.headers as Record<string, unknown>)[actingHeader];
      const caller = await this.doorCallers.callerOf(
        operation,
        needs,
        typeof as === 'string' ? as : undefined,
      );
      if (caller) attachSignedIn(request, caller);
      this.adapterHost.httpAdapter.setHeader(response, 'cache-control', 'no-store');
      return true;
    }
    const limited = !this.reflector.getAllAndOverride<boolean | undefined>(
      notFloodLimitedKey,
      targets,
    );
    const countSignedOut = async () => {
      if (limited) await this.floodLimit.signedOut(request.ip);
    };
    if (this.reflector.getAllAndOverride<boolean | undefined>(isPublicKey, targets)) {
      await countSignedOut();
      return true;
    }
    const bearer = readBearer(request);
    const origin = requestOrigin(request);
    const caller = bearer.sent
      ? await this.byToken(bearer, origin, countSignedOut)
      : await this.bySession(request, response, countSignedOut);
    if (limited) await this.countSignedIn(targets, request, caller);
    if (!bearer.sent) await this.throughScreen(request, caller);
    this.adapterHost.httpAdapter.setHeader(response, 'cache-control', 'no-store');
    this.checkCallerMay(targets, caller);
    attachSignedIn(request, { ...caller.signedIn, origin });
    return true;
  }

  /**
   * Counts the call against the caller's flood limit: a person's tokens and their plugin screens
   * each apart from their browser, a plugin's in its organization apart from every person's.
   */
  private async countSignedIn(
    targets: Route['targets'],
    request: GuardedRequest,
    caller: Caller,
  ): Promise<void> {
    const count =
      this.reflector.getAllAndOverride<UserCount | undefined>(floodCountKey, targets) ?? 'general';
    const { plugin, membership } = caller.signedIn;
    if (plugin) {
      await this.floodLimit.plugin(count, membership.organizationId, plugin.name);
      return;
    }
    await this.floodLimit.signedIn(count, caller.signedIn.user.id, cameThrough(request, caller));
  }

  /**
   * Refuses what the caller may not do at this endpoint: a plugin, every internal endpoint and
   * every one about a person (`403 not_for_plugins`), and anyone but a plugin token, every one
   * only for plugins (`403 plugin_only`), before anything else; with a token or
   * through a plugin screen, what its scopes don't cover (see {@link checkScopesCover}); then,
   * unless the endpoint is `@AnyRole()`, the action its `@Needs()` names when their role doesn't
   * hold it.
   */
  private checkCallerMay(targets: Route['targets'], caller: Caller): void {
    const anyRole = this.reflector.getAllAndOverride<boolean | undefined>(anyRoleKey, targets);
    const needs = this.reflector.getAllAndOverride<Action | undefined>(needsKey, targets);
    const { plugin } = caller.signedIn;
    const { screen } = caller;
    if ((plugin ?? screen) && refusesPlugins(this.reflector, targets)) throw notForPlugins();
    if (!plugin && onlyForPlugins(this.reflector, targets)) throw pluginOnly();
    if (caller.scopes) this.checkScopesCover(targets, caller.scopes, anyRole ? undefined : needs);
    if (screen) {
      this.checkScopesCover(targets, screen.scopes, anyRole ? undefined : needs, (scope) =>
        pluginLacksScope(screen.plugin.displayName, scope),
      );
    }
    if (!anyRole && !caller.signedIn.plugin) checkRoleHolds(caller.signedIn.membership.role, needs);
  }

  /**
   * Narrows a signed-in person's `caller` to the plugin `request`'s plugin header names (ADR
   * 0091), when it sends one: refused with `403 plugin_not_enabled` unless that plugin is
   * installed, on and running in their organization right now.
   */
  private async throughScreen(request: GuardedRequest, caller: Caller): Promise<void> {
    const named = (request.headers as Record<string, unknown>)[pluginScreenHeader];
    if (named === undefined) return;
    const { organizationId } = caller.signedIn.membership;
    const found =
      typeof named === 'string' ? await this.pluginScreens.find(organizationId, named) : undefined;
    if (!found) throw pluginNotEnabled();
    caller.signedIn = { ...caller.signedIn, throughPlugin: found.plugin };
    caller.screen = found;
  }

  /**
   * The caller a token names, by its kind: an access token's user (noting the token's use from
   * `origin`) or a plugin token's plugin. A failing token never falls back to the cookie.
   */
  private async byToken(
    bearer: Exclude<BearerHeader, { sent: false }>,
    origin: RequestOrigin,
    countSignedOut: () => Promise<void>,
  ): Promise<Caller> {
    const caller = bearer.broken ? undefined : await this.callerOf(bearer.token, origin);
    if (!caller) {
      await countSignedOut();
      throw bearer.broken ? invalidRequest() : invalidToken();
    }
    return caller;
  }

  /** The caller the token `token` names by its kind, or nothing when it isn't working. */
  private async callerOf(token: string, origin: RequestOrigin): Promise<Caller | undefined> {
    switch (kindOfToken(token)) {
      case 'access': {
        const found = await this.tokens.find(token);
        if (!found) return undefined;
        await this.tokens.noteUse(found.accessToken.id, origin);
        return {
          signedIn: {
            ...found.signedIn,
            session: null,
            accessToken: found.accessToken,
            plugin: null,
          },
          scopes: found.scopes,
        };
      }
      case 'plugin': {
        const found = await this.pluginTokens.find(token);
        if (!found) return undefined;
        return {
          signedIn: { ...found.signedIn, session: null, accessToken: null },
          scopes: found.scopes,
        };
      }
      case undefined:
        return undefined;
    }
  }

  /** The caller a session cookie names, extending the cookie when the visit extends the session. */
  private async bySession(
    request: GuardedRequest,
    response: unknown,
    countSignedOut: () => Promise<void>,
  ): Promise<Caller> {
    const token = this.cookie.read(request);
    const found = token === undefined ? undefined : await this.sessions.find(token);
    if (token === undefined || !found) {
      await countSignedOut();
      if (token !== undefined) this.cookie.clear(request, response);
      throw notSignedIn();
    }
    if (found.extended) {
      const { at, expiresAt } = found.extended;
      this.cookie.write(request, response, token, expiresAt, at);
    }
    return { signedIn: { ...found.signedIn, accessToken: null, plugin: null } };
  }

  /**
   * Refuses a caller held to scopes (a token's, or a plugin screen's plugin's) an internal
   * endpoint, before anything else, then the endpoint's action (none for `@AnyRole()`) when the
   * `held` scopes don't cover its scope (`lacking` saying so). An action no scope gives is only
   * ever on internal endpoints, and is refused like one.
   */
  private checkScopesCover(
    targets: Route['targets'],
    held: readonly Scope[],
    needs: Action | undefined,
    lacking: (scope: Scope) => ProblemException = insufficientScope,
  ): void {
    if (internalReasonOf(this.reflector, targets) !== undefined) throw notForAccessTokens();
    if (needs === undefined) return;
    const scope = scopeOf(needs);
    if (scope === undefined) throw notForAccessTokens();
    if (!scopesCover(held, scope)) throw lacking(scope);
  }
}
