import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { createElement, useEffect, useState } from 'react';
import { vi } from 'vitest';

// The browser's `fetch` as a plugin section's `api` reaches it (ADR 0106): our page sends those
// requests itself, with the person's sign-in, so tests stand in for the browser's own `fetch`.

/** One request our page sent for a section's `api`, as the browser would have sent it. */
interface ScreenRequestSent {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  /** Whether the browser sends the person's session cookie with it. */
  readonly credentials: RequestCredentials;
  readonly body: string;
}

/**
 * Puts a stand-in for the browser's `fetch` in place: every request is listed in `sent`, and
 * `answer` (settable) gives its response.
 */
export function fakeScreenFetch() {
  const fake = {
    sent: [] as ScreenRequestSent[],
    answer: (): Promise<Response> => Promise.resolve(Response.json({ items: [] })),
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    fake.sent.push({
      method: request.method,
      url: request.url,
      headers: Object.fromEntries(request.headers),
      credentials: request.credentials,
      body: await request.text(),
    });
    return fake.answer();
  });
  return fake;
}

/** A plugin part (section, tab or settings section) that reads document `d1` through its `api`. */
export function ReadingThroughApi({ api }: { api: PaperStack }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    void api.documents.get({ path: { id: 'd1' } }).then((read) => {
      setSaid(`Read ${read.title}`);
    });
  }, [api]);
  return createElement('p', null, said);
}

/** Has {@link fakeScreenFetch}'s `fake` answer every request with document `d1`, "Invoice". */
export function answerInvoice(fake: ReturnType<typeof fakeScreenFetch>): void {
  fake.answer = () => Promise.resolve(Response.json({ id: 'd1', title: 'Invoice' }));
}

/**
 * The one request {@link ReadingThroughApi} of plugin `plugin` sends: as the person looking (their
 * session cookie goes with it), with the plugin header, and with no token or other header.
 */
export const readThrough = (plugin: string): ScreenRequestSent[] => [
  {
    method: 'GET',
    url: `${location.origin}/api/v1/documents/d1`,
    headers: { accept: 'application/json', 'paperstack-plugin': plugin },
    credentials: 'same-origin',
    body: '',
  },
];
