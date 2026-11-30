import { type NextRequest, NextResponse } from 'next/server';
import { isBeingRestored } from '@/lib/api/being-restored';
import { createApiClient, quickCheck } from '@/lib/api/client';
import {
  createPageGate,
  type GateDecision,
  type MeAnswer,
  type PageVisit,
  type SetupAnswer,
} from '@/page-gate';
import { requestIdOnly } from '@/request-id';
import { settings } from '@/settings';
import { createSharedMe } from '@/shared-me';
import { encodeSignedIn, signedInHeader } from '@/signed-in';
import { headersForApi, sentSessionCookie } from '@/visitor';

/** A page request as the proxy sees it: the visit, and the request's own headers. */
interface ProxyVisit extends PageVisit {
  headers: Headers;
}

/** Asks the api directly on the private network whether setup is done, under the request's id. */
async function askSetup({ headers }: ProxyVisit): Promise<SetupAnswer> {
  try {
    const { data, error, response } = await createApiClient(settings().API_INTERNAL_URL).GET(
      '/api/v1/setup',
      { ...quickCheck(), headers: requestIdOnly(headers) },
    );
    if (isBeingRestored(response.status, error)) return 'restoring';
    return data ?? 'unreachable';
  } catch {
    return 'unreachable';
  }
}

/**
 * Asks the api on the private network who is signed in, as the visitor. Any `Set-Cookie` it answers
 * with (a session extended, or a refused cookie cleared) is collected into `setCookies` for the
 * browser.
 */
async function askMe(headers: Headers, setCookies: string[]): Promise<MeAnswer> {
  try {
    const { data, error, response } = await createApiClient(settings().API_INTERNAL_URL).GET(
      '/api/v1/me',
      { ...quickCheck(), headers },
    );
    setCookies.push(...response.headers.getSetCookie());
    if (data) return { signedIn: data };
    if (isBeingRestored(response.status, error)) return 'restoring';
    return response.status === 401 ? 'signed-out' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

const pageGate = createPageGate(askSetup);
const sharedMe = createSharedMe();

/**
 * Who is signed in for this request, shared with the session's other page requests of the moment
 * (see `createSharedMe`). The session is the cookie and the address web asks the api for.
 */
function whoIsSignedIn(request: NextRequest, setCookies: string[]): Promise<MeAnswer> {
  const headers = headersForApi(request.headers, request.nextUrl);
  const cookie = headers.get('cookie');
  const session =
    cookie === null
      ? undefined
      : [cookie, headers.get('x-forwarded-proto'), headers.get('x-forwarded-host')].join('\n');
  // The sign-in page always asks: it sends a signed-in visitor on, so an answer from before their
  // session ended elsewhere would send them round in a loop.
  return sharedMe({
    session,
    fresh: request.nextUrl.pathname === '/sign-in',
    ask: () => askMe(headers, setCookies),
  });
}

// Load-bearing (ADR 0008): the proxy must never run on /api. Next.js buffers the body of every
// request the proxy sees and silently cuts it at 10 MB, which would break uploads.
export const config = {
  matcher: ['/((?!api(?:/|$)).*)'],
};

/** The response for a decision. Pages get the signed-in person in the internal header, and only from here. */
function respond(request: NextRequest, decision: GateDecision): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete(signedInHeader);
  switch (decision.kind) {
    case 'through':
      if (decision.signedIn) headers.set(signedInHeader, encodeSignedIn(decision.signedIn));
      return NextResponse.next({ request: { headers } });
    case 'redirect': {
      const response = NextResponse.redirect(new URL(decision.to, request.url), 307);
      response.headers.set('cache-control', 'no-store');
      return response;
    }
    case 'cant-reach':
      return NextResponse.rewrite(new URL('/server-unreachable', request.url), {
        status: 503,
        request: { headers },
      });
    case 'being-restored':
      return NextResponse.rewrite(new URL('/being-restored', request.url), {
        status: 503,
        request: { headers },
      });
  }
}

/** Runs before every page request: applies the page gate (setup, then sign-in). */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const setCookies: string[] = [];
  const decision = await pageGate({
    path: request.nextUrl.pathname,
    search: request.nextUrl.search,
    sentSessionCookie: sentSessionCookie(
      request.headers,
      request.nextUrl,
      request.cookies.getAll().map(({ name }) => name),
    ),
    askMe: () => whoIsSignedIn(request, setCookies),
    headers: request.headers,
  });
  const response = respond(request, decision);
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}
