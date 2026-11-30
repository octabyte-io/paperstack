import {
  HttpStatus,
  Injectable,
  type MiddlewareConsumer,
  Module,
  type NestMiddleware,
  type NestModule,
} from '@nestjs/common';
import { readBearer } from '../access-tokens/bearer-header.js';
import { ProblemException } from '../api-pattern/problem.js';
import { type CookieRequest, SessionCookie } from '../sessions/session-cookie.js';
import { SessionsModule } from '../sessions/sessions.module.js';

/** What the check reads from a request. `host` is the public host (trusted `X-Forwarded-Host`, else `Host`). */
interface CsrfRequest extends CookieRequest {
  method: string;
  host?: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders: string[];
}

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const allowedFetchSites = new Set(['same-origin', 'none']);

/** Whether the browser's `Origin` names the same host the visitor asked for. */
function originMatchesHost(origin: string, host: string | undefined): boolean {
  if (host === undefined) return false;
  try {
    const { protocol, host: originHost } = new URL(origin);
    // Parsed the same way, so case and a default port (`:443`) don't make a difference.
    return originHost === new URL(`${protocol}//${host}`).host;
  } catch {
    return false; // `null` or anything else that isn't an origin.
  }
}

/**
 * Whether a request may change anything. A browser says where a request came from in
 * `Sec-Fetch-Site`, or (older browsers) in `Origin`; a request with neither comes from a
 * non-browser client or web's own server, which carry no visitor's cookies on their own.
 */
function mayChange(request: CsrfRequest): boolean {
  const fetchSite = request.headers['sec-fetch-site'];
  if (typeof fetchSite === 'string') return allowedFetchSites.has(fetchSite);
  const origin = request.headers.origin;
  if (typeof origin === 'string') return originMatchesHost(origin, request.host);
  return true;
}

/** Whether the browser is opening a whole page (a link followed, an address typed), not a frame. */
function isPageOpening(request: CsrfRequest): boolean {
  return (
    request.headers['sec-fetch-mode'] === 'navigate' &&
    request.headers['sec-fetch-dest'] === 'document'
  );
}

/**
 * Whether a read signed in by cookie may go on: not from another site (`Sec-Fetch-Site:
 * cross-site`) or from an opaque origin such as a sandboxed frame (`Origin: null`), unless it opens
 * a whole page, so a PaperStack link shared on another site still opens.
 */
function mayReadByCookie(request: CsrfRequest): boolean {
  if (isPageOpening(request)) return true;
  return request.headers['sec-fetch-site'] !== 'cross-site' && request.headers.origin !== 'null';
}

@Injectable()
class CsrfMiddleware implements NestMiddleware<CsrfRequest> {
  constructor(private readonly cookie: SessionCookie) {}

  use(request: CsrfRequest, _: unknown, next: () => void): void {
    if (!this.isAllowed(request)) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'csrf_rejected',
        'This request came from another site and was blocked.',
      );
    }
    next();
  }

  private isAllowed(request: CsrfRequest): boolean {
    if (!safeMethods.has(request.method)) return mayChange(request);
    return !this.signedInByCookie(request) || mayReadByCookie(request);
  }

  /** Whether the request would be signed in by its session cookie: one is sent, and no token. */
  private signedInByCookie(request: CsrfRequest): boolean {
    return this.cookie.read(request) !== undefined && !readBearer(request).sent;
  }
}

/**
 * Refuses, on the whole api, cross-site changing requests (POST, PUT, PATCH, DELETE), signed in or
 * not, so another website can't make a visitor's browser change anything here; and cross-site
 * reads that carry the session cookie, except a whole page opening, so neither another site nor a
 * sandboxed plugin frame can read through the visitor's sign-in (ADR 0091). A request with a token
 * is never read by cookie. No CSRF tokens: the browser's own headers decide, with the cookie's
 * `SameSite=Lax` as a second layer.
 */
@Module({ imports: [SessionsModule] })
export class CsrfModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CsrfMiddleware).forRoutes('*path');
  }
}
