// Document events in `pnpm smoke` (scripts/smoke.ts), on the built images, read through the web
// port from the `event` part of an upload's audit entry: after the api and the worker restart, an
// earlier upload's `document.created` is still delivered, both of its handlers (search text and
// thumbnail) done; with the worker stopped, a fresh upload's event waits, and once the worker is
// back it is delivered (scripts/smoke-thumbnails.ts then sees its thumbnail arrive).
import { expectEqual, get, step } from './smoke-http.ts';

/** How long the worker may take to deliver an upload's event to both of its handlers. */
const deliverySeconds = 60;

/** What the steps compare of an upload's event: its name, status and each handler's state. */
interface EventFacts {
  name: string | undefined;
  status: string | undefined;
  handlers: { name: string; state: string }[];
}

interface EntryEvent {
  kept: boolean;
  name: string;
  status?: string;
  handlers?: { name: string; state: string }[];
}

/** The event document `documentId`'s upload entry sent, read from the single entry answer. */
async function uploadEventOf(cookie: string, documentId: string): Promise<EventFacts> {
  const listed = await get(
    `/api/v1/audit-entries?subject=${documentId}&activity=document.uploaded`,
    cookie,
  );
  expectEqual(listed.status, 200, 'GET /api/v1/audit-entries status');
  const [entry] = (JSON.parse(listed.body) as { items: { id: string }[] }).items;
  if (!entry) throw new Error(`no document.uploaded entry for document ${documentId}`);
  const answer = await get(`/api/v1/audit-entries/${entry.id}`, cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/audit-entries/{id} status');
  const { event } = JSON.parse(answer.body) as { event: EntryEvent | null };
  return {
    name: event?.name,
    status: event?.status,
    handlers: (event?.handlers ?? []).map(({ name, state }) => ({ name, state })),
  };
}

/** Waits until the upload's `document.created` is delivered, search text and thumbnail both done. */
export function uploadEventIsDelivered(
  cookie: string,
  documentId: string,
  what: string,
  seconds = deliverySeconds,
): Promise<void> {
  return step(
    `${what}: its document.created event is delivered, search text and thumbnail both done`,
    async () => {
      expectEqual(
        await uploadEventOf(cookie, documentId),
        {
          name: 'document.created',
          status: 'delivered',
          handlers: [
            { name: 'search-text', state: 'done' },
            { name: 'thumbnail', state: 'done' },
          ],
        },
        'upload event',
      );
    },
    seconds,
  );
}

/** Fails unless the upload's `document.created` is still waiting for the worker to read it. */
export function uploadEventIsWaiting(
  cookie: string,
  documentId: string,
  what: string,
): Promise<void> {
  return step(`${what}: its document.created event is waiting`, async () => {
    expectEqual(
      await uploadEventOf(cookie, documentId),
      { name: 'document.created', status: 'waiting', handlers: [] },
      'upload event',
    );
  });
}
