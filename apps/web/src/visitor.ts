import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import { requestIdHeader } from './request-id';
import type { TrustsProxy } from './trusted-proxies';

/** The connection a request reached web on, as Node sees it. */
export interface Connection {
  /** The address of the hop in front of web (its socket peer). */
  peer: string | undefined;
  /** Whether that connection is itself https. */
  encrypted: boolean;
  headers: IncomingHttpHeaders;
}

/** Who web decided the visitor is: one clean address, scheme and host (ADR 0037). */
export interface Visitor {
  /**
   * The visitor's IP address, or `unknown` when a trusted proxy forwarded something else or web
   * doesn't know the hop in front, so the api counts it under its shared `unknown` key.
   */
  ip: string;
  scheme: 'http' | 'https';
  host: string | undefined;
}

/** The values of a header, every repeat and comma-separated entry in order, trimmed and non-empty. */
function listed(headers: IncomingHttpHeaders, name: string): string[] {
  return [headers[name] ?? []]
    .flat()
    .flatMap((value) => value.split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * The visitor's address behind a trusted `peer`: `X-Forwarded-For` read from the right, past
 * trusted hops only, so an entry the visitor wrote themselves is never reached. When every hop is
 * trusted, the furthest one; with no forwarded address, the peer itself.
 */
function forwardedIp(headers: IncomingHttpHeaders, peer: string, trusts: TrustsProxy): string {
  const hops = listed(headers, 'x-forwarded-for');
  let visitor = peer;
  for (const hop of hops.reverse()) {
    visitor = hop;
    if (!trusts(hop)) break;
  }
  return isIP(visitor) === 0 ? 'unknown' : visitor;
}

/**
 * Decides who the visitor is (ADR 0037). Only when the hop in front of web is a trusted proxy are
 * its `X-Forwarded-For`, `-Proto` and `-Host` believed; for the scheme and host, the last value
 * listed, which that proxy wrote. From anyone else, and for whatever a trusted proxy left out,
 * web uses its own connection: the peer's address, its own scheme and its `Host`.
 */
export function decideVisitor(connection: Connection, trusts: TrustsProxy): Visitor {
  const { peer, encrypted, headers } = connection;
  const own: Visitor = {
    ip: peer ?? 'unknown',
    scheme: encrypted ? 'https' : 'http',
    host: listed(headers, 'host').at(-1),
  };
  if (peer === undefined || !trusts(peer)) return own;
  const scheme = listed(headers, 'x-forwarded-proto').at(-1)?.toLowerCase();
  return {
    ip: forwardedIp(headers, peer, trusts),
    scheme: scheme === 'http' || scheme === 'https' ? scheme : own.scheme,
    host: listed(headers, 'x-forwarded-host').at(-1) ?? own.host,
  };
}

/**
 * The visitor's headers the api needs to know who is asking and from where, and the request's id
 * web gave it at the door, so the api's lines carry it.
 */
const passedToApi = [
  'cookie',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  requestIdHeader,
];

/** The parts of web's own incoming address these read. */
type Address = Pick<URL, 'protocol' | 'host'>;

/** The scheme of web's own incoming connection: `http` or `https`. */
const ownScheme = (url: Address) => url.protocol.replace(/:$/, '');

/**
 * The visitor's scheme: the `X-Forwarded-Proto` web decided at the door (see
 * `request-start.ts`), else the scheme of web's own incoming connection.
 */
function visitorScheme(headers: Headers, url: Address): string {
  return headers.get('x-forwarded-proto') ?? ownScheme(url);
}

/**
 * The address the visitor opened PaperStack on: `scheme://host[:port]` from the
 * `X-Forwarded-Proto` / `-Host` web decided at the door, else from web's own connection and
 * `Host`. A port the scheme implies is left out, so it compares equal to the public address.
 */
export function visitorAddress(headers: Headers, url: Address): string {
  const host = headers.get('x-forwarded-host') ?? headers.get('host') ?? url.host;
  return new URL(`${visitorScheme(headers, url)}://${host}`).origin;
}

/**
 * Whether the browser sent the session cookie the api reads for this visit: the `__Host-` one
 * over https, the plain one over http. A cookie under the other scheme's name is ignored by the
 * api, so it says nothing about a session that ended.
 */
export function sentSessionCookie(
  headers: Headers,
  url: Address,
  cookieNames: Iterable<string>,
): boolean {
  const name =
    visitorScheme(headers, url) === 'https' ? '__Host-paperstack_session' : 'paperstack_session';
  return [...cookieNames].includes(name);
}

/**
 * The headers web asks the api with, as the visitor: their cookie, the one clean address, scheme
 * and host web decided at the door, and the request's id. A missing scheme or host is set from web's own
 * incoming connection (its scheme and `Host`).
 */
export function headersForApi(incoming: Headers, url: Address): Headers {
  const headers = new Headers();
  for (const name of passedToApi) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (!headers.has('x-forwarded-proto')) headers.set('x-forwarded-proto', ownScheme(url));
  if (!headers.has('x-forwarded-host')) {
    headers.set('x-forwarded-host', incoming.get('host') ?? url.host);
  }
  return headers;
}
