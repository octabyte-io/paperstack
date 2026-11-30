import { type CookieSerializeOptions, Inject, Injectable, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { getRequestCookie } from '@nestjs/core/helpers/cookies/request-cookies.js';
import { PUBLIC_URL, type PublicUrl } from '../settings/public-url.js';
import type { SignInOrigin } from './sessions.service.js';

/** What the cookie needs from a request. `protocol` is the visitor's real scheme (trusted proxies). */
export interface CookieRequest {
  protocol: string;
}

/** A request that starts a session: also where it comes from. */
export interface SignInRequest extends CookieRequest {
  ip?: string;
  headers: { 'user-agent'?: string };
}

/**
 * The cookie's name and flags for this visit, decided per request with no setting: over https the
 * `__Host-` name and `Secure` (never sent over plain http, never set by a subdomain); over plain
 * http, as on a home network, a plain name without `Secure` so sign-in still works.
 */
function cookieFor(request: CookieRequest): { name: string; options: CookieSerializeOptions } {
  const secure = request.protocol === 'https';
  return {
    name: secure ? '__Host-paperstack_session' : 'paperstack_session',
    options: { httpOnly: true, path: '/', sameSite: 'lax', secure },
  };
}

/** Logged the first time in a run that a sign-in arrives over http on an https install. */
const plainCookieOnHttpsInstall =
  'A sign-in arrived over http while PUBLIC_URL is https, so the browser got the plain session cookie without Secure. Your proxy is probably not sending X-Forwarded-Proto: see "Check your cookie is secure" on the HTTPS and your proxy page of the Server guide.';

/** The session cookie: the only place the api reads or writes it. */
@Injectable()
export class SessionCookie {
  private readonly logger = new Logger('Session cookie');
  /** Whether this run has already warned about a plain cookie on an https install. */
  private warned = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(PUBLIC_URL) private readonly publicUrl: PublicUrl,
  ) {}

  /** The session token the browser sent under the name that fits this visit's scheme. */
  read(request: CookieRequest): string | undefined {
    return getRequestCookie(request, cookieFor(request).name);
  }

  /** Where a session started by `request` comes from, with the session token it presented, if any. */
  originOf(request: SignInRequest): SignInOrigin {
    return {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
      presentedToken: this.read(request),
    };
  }

  /** Sets the cookie, kept by the browser (across restarts) until the session expires. */
  write(
    request: CookieRequest,
    response: unknown,
    token: string,
    expiresAt: Date,
    now: Date,
  ): void {
    const { name, options } = cookieFor(request);
    const maxAge = Math.floor((expiresAt.getTime() - now.getTime()) / 1000);
    this.adapterHost.httpAdapter.setCookie(response, name, token, { ...options, maxAge });
  }

  /**
   * Sets the cookie of a session a sign-in started by `request` (see {@link write}). The cookie
   * still goes out over http (a LAN visit to an https install keeps working), but the first such
   * sign-in in a run on an https install is logged: it almost always means a proxy that drops
   * `X-Forwarded-Proto`. Once per run, so a busy install's log stays readable.
   */
  writeOnSignIn(
    request: CookieRequest,
    response: unknown,
    session: { token: string; expiresAt: Date; createdAt: Date },
  ): void {
    if (
      request.protocol !== 'https' &&
      !this.warned &&
      this.publicUrl.address?.startsWith('https:')
    ) {
      this.warned = true;
      this.logger.warn(plainCookieOnHttpsInstall);
    }
    this.write(request, response, session.token, session.expiresAt, session.createdAt);
  }

  clear(request: CookieRequest, response: unknown): void {
    const { name, options } = cookieFor(request);
    this.adapterHost.httpAdapter.clearCookie(response, name, options);
  }
}
