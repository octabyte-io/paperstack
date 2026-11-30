import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import { noteDoer } from '../logging/request-context.js';
import type { SignedInAs } from './sessions.schemas.js';

/**
 * Where a request comes from: the visitor's IP as Express reads it past trusted proxies, and the
 * user agent the request sent; `null` for what it didn't say. Always this request's own, never the
 * values saved on the session.
 */
export interface RequestOrigin {
  ip: string | null;
  userAgent: string | null;
}

/** Where `request` comes from. */
export const requestOrigin = (request: {
  ip?: string;
  headers: { 'user-agent'?: string };
}): RequestOrigin => ({
  ip: request.ip ?? null,
  userAgent: request.headers['user-agent'] ?? null,
});

/** The access token a call came through, named as it is anywhere: never the token itself. */
export interface CallingToken {
  id: string;
  name: string;
  hint: string;
}

/**
 * The plugin a call came from through its plugin token (ADR 0076), or a person's call came through
 * from a plugin screen (ADR 0091): its fixed name, and its display name and version at this moment.
 */
export interface CallingPlugin {
  name: string;
  displayName: string;
  version: string;
}

/**
 * Who is calling, handed to guarded endpoints by `@SignedIn()`: the user and their membership,
 * shaped as in {@link SignedInAs}, how they came in (a browser's session, an access token, or a
 * plugin token), and where this request comes from.
 *
 * A plugin token's call is the plugin's own (ADR 0061, ADR 0076): `plugin` names it, Sight shows it
 * what a plugin may see, its approved scopes are its only limit, and its entries name it as the
 * doer. Its `membership` names its organization with no membership of anyone (an id no membership
 * has, and the least role, so nothing a person's membership gives ever reaches it); its `user` is
 * the person who installed it, only where a row must name a user (who made or last changed it;
 * ADR 0085).
 */
export interface SignedInContext extends Pick<SignedInAs, 'user' | 'membership'> {
  /** The browser session of the call; none for a call through a token. */
  session: { id: string } | null;
  /** The access token the call came through; none for a browser's or a plugin's call. */
  accessToken: CallingToken | null;
  /** The plugin whose plugin token the call came through; none for anyone else's call. */
  plugin: CallingPlugin | null;
  /**
   * Set for a person's call from a plugin's screen (ADR 0091): the call is the person's, narrowed
   * to never more than this plugin (its approved scopes and its Sight). Left out for every other
   * call.
   */
  throughPlugin?: CallingPlugin;
  origin: RequestOrigin;
  /**
   * Set for a call through the local-only door from the server's command line (ADR 0089): its
   * audit entries carry the command-line mark. Left out for every other call.
   */
  fromCommandLine?: true;
}

/**
 * The user behind a call, whom `me` names: none for a plugin's call, which has no person behind it,
 * not even the person who installed it (ADR 0085).
 */
export const personBehind = (signedIn: SignedInContext): string | null =>
  signedIn.plugin ? null : signedIn.user.id;

/**
 * The browser session of a call to an internal endpoint, which an access token never reaches: its
 * service may rely on there being one.
 */
export function browserSessionOf(signedIn: SignedInContext): { id: string } {
  if (!signedIn.session) throw new Error('An internal endpoint was reached without a session');
  return signedIn.session;
}

export const isPublicKey = 'paperstack:public';

/**
 * Opens an endpoint (or every endpoint of a controller) to callers who are not signed in. Every
 * endpoint without it is locked by the global guard.
 */
export const Public = () => SetMetadata(isPublicKey, true);

const contextKey = Symbol('signed-in');

type CarriesContext = Record<typeof contextKey, SignedInContext | undefined>;

/** Called by the guard once it knows who is calling. */
export function attachSignedIn(request: object, context: SignedInContext): void {
  (request as CarriesContext)[contextKey] = context;
  // A session's call logs as its person, an access token's as the token, a plugin token's as the
  // plugin (ADR 0130).
  noteDoer(
    context.plugin
      ? { plugin: context.plugin.name }
      : context.accessToken
        ? { tokenId: context.accessToken.id }
        : { userId: context.user.id },
  );
}

/**
 * Who is calling a guarded endpoint, read from its request; for code that sees the request but
 * can't take `@SignedIn()`, such as an upload's storage engine.
 */
export function signedInOf(request: object): SignedInContext {
  const signedIn = (request as CarriesContext)[contextKey];
  // Only reachable on an endpoint marked public, where nobody may be signed in.
  if (!signedIn) throw new Error('Asked who is signed in on a public endpoint');
  return signedIn;
}

/** Hands a guarded endpoint who is calling: `me(@SignedIn() auth: SignedInContext)`. */
export const SignedIn = createParamDecorator((_: unknown, context: ExecutionContext) =>
  signedInOf(context.switchToHttp().getRequest<object>()),
);
