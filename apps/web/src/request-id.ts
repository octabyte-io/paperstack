/**
 * The header a request's id travels on: web gives every incoming request a fresh one (see
 * `request-start.ts`) and sends it to the api with each call made for that request (ADR 0130).
 */
export const requestIdHeader = 'x-request-id';

/**
 * The headers of a server-side api call made for a request but not as its visitor (such as asking
 * whether setup is done, or how the stack is): only the request's id, so the api's lines carry it.
 */
export function requestIdOnly(incoming: Headers): Headers {
  const headers = new Headers();
  const requestId = incoming.get(requestIdHeader);
  if (requestId !== null) headers.set(requestIdHeader, requestId);
  return headers;
}
