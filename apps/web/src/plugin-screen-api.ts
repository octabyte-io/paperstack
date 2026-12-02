import { PaperStack } from '@octabyte-io/paperstack-api-client';
import { pluginScreenHeader } from '@paperstack/limits';

// A plugin section's `api` (ADR 0106, ADR 0091): the typed client a plugin's server code gets, but
// every request goes out from our page as the person looking. Our page sends it to its own address
// under `/api/v1` only, with the person's sign-in (their session cookie) and the header naming the
// plugin, so the api allows never more than the person and never more than the plugin. No token
// ever reaches a section. A native section's client sends through here directly; a sandboxed
// section's requests come over the message bridge and are sent the same way.

/** The only request headers a section's request keeps: what its body is, and what it accepts. */
const keptHeaders = new Set(['accept', 'content-type']);

/** A section's api request as plain data, as it travels over the message bridge. */
export interface ScreenRequest {
  readonly method: string;
  /** The address on our page's own host, from `/api/v1` on, with its query. */
  readonly path: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: ArrayBuffer | null;
}

/** The api's whole response to a section's request, as plain data. */
export interface ScreenAnswer {
  readonly status: number;
  readonly headers: [string, string][];
  readonly body: ArrayBuffer;
}

/** A request our page refused to send: its address isn't one of the api's on our page's host. */
export class NotAnApiAddress extends Error {
  readonly code = 'not_an_api_address';

  constructor(path: string) {
    super(`A plugin’s screen may only reach PaperStack’s api under /api/v1, not ${path}.`);
  }
}

/**
 * The full address of `path` on our page's own host, when it is one of the api's under `/api/v1`:
 * never a full address, another host or a path that leaves `/api/v1` (such as by `..`).
 */
function apiAddressOf(path: string): URL | undefined {
  if (!path.startsWith('/api/v1/') || path.startsWith('//') || path.includes('\\')) return;
  const address = new URL(path, window.location.origin);
  const stays =
    address.origin === window.location.origin && address.pathname.startsWith('/api/v1/');
  return stays ? address : undefined;
}

/**
 * Sends `request` of plugin `plugin`'s screen as the person looking, and gives back the api's
 * whole response. Throws {@link NotAnApiAddress} before sending anything for an address that isn't
 * the api's; a request that got no answer throws as `fetch` does.
 */
export async function sendThroughScreen(
  plugin: string,
  request: ScreenRequest,
): Promise<ScreenAnswer> {
  const address = apiAddressOf(request.path);
  if (!address) throw new NotAnApiAddress(request.path);
  const headers = new Headers(
    request.headers.filter(([name]) => keptHeaders.has(name.toLowerCase())) as [string, string][],
  );
  headers.set(pluginScreenHeader, plugin);
  const response = await fetch(address, {
    method: request.method,
    headers,
    body: request.body,
    // The person's session cookie goes with it, as with every request of our page.
    credentials: 'same-origin',
  });
  return {
    status: response.status,
    headers: [...response.headers],
    body: await response.arrayBuffer(),
  };
}

/** Whether a response of `status` has no body at all. */
const bodiless = (status: number) => [101, 204, 205, 304].includes(status);

/** `answer` as the `Response` the api-client reads. */
function responseOf(answer: ScreenAnswer): Response {
  return new Response(bodiless(answer.status) ? null : answer.body, {
    status: answer.status,
    headers: answer.headers,
  });
}

/**
 * The `api` of a native section of plugin `plugin`: its requests go out from our page as the
 * person looking, through {@link sendThroughScreen}.
 */
export function screenApi(plugin: string): PaperStack {
  return new PaperStack({
    // A page drawn on the server first (a plugin's page opened on its Settings tab) makes its
    // client there too, with no `window`; nothing is sent from there, so its address is a stand-in.
    url: typeof window === 'undefined' ? 'http://server.invalid' : window.location.origin,
    fetch: async (request) => {
      const address = new URL(request.url);
      const path =
        address.origin === window.location.origin ? address.pathname + address.search : request.url;
      const body = request.body === null ? null : await request.arrayBuffer();
      const answer = await sendThroughScreen(plugin, {
        method: request.method,
        path,
        headers: [...request.headers],
        body,
      });
      return responseOf(answer);
    },
  });
}
