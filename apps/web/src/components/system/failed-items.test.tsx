// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FailedDeliveryItem, FailedJobItem } from '@/failed-queue-items';
import type { paths } from '@/lib/api/schema.gen';
import type { SystemQueues } from '@/system-queues';
import { SystemWork } from './system-work';

/** The calls the fake api got (method, path and query), and its answers by call. */
const api = vi.hoisted(() => ({
  calls: [] as string[],
  answers: new Map<string, { status: number; body?: unknown }[]>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        const call = `${request.method} ${url.pathname}${url.search}`;
        api.calls.push(call);
        const queued = api.answers.get(call) ?? [];
        const answer = (queued.length > 1 ? queued.shift() : queued[0]) ?? {
          status: 500,
          body: {},
        };
        return Promise.resolve(
          answer.body === undefined
            ? new Response(null, { status: answer.status })
            : Response.json(answer.body, { status: answer.status }),
        );
      },
    }),
}));

/** Answers `call` with each of `answers` in turn, the last one from then on. */
const answer = (call: string, ...answers: { status: number; body?: unknown }[]) => {
  api.answers.set(call, answers);
};

const listThumbnails = 'GET /api/v1/system/queues/thumbnails/failed';
const retryAll = 'POST /api/v1/system/queues/thumbnails/retry-failed';
const retryOf = (id: string) => `POST /api/v1/system/queues/thumbnails/failed/${id}/retry`;

const itemOf = (n: number, fields: Partial<FailedJobItem> = {}): FailedJobItem => ({
  kind: 'job',
  id: `thumbnail-0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c${String(n).padStart(2, '0')}`,
  documentId: `0193a6f2-9f41-7a7e-8d42-6f8b1e5a7d${String(n).padStart(2, '0')}`,
  title: `Invoice ${String(n)}`,
  version: 2,
  reason: `Could not draw page ${String(n)}`,
  tries: 5,
  failedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
  gaveUp: false,
  ...fields,
});

const deliveryOf = (n: number, fields: Partial<FailedDeliveryItem> = {}): FailedDeliveryItem => {
  const eventId = `0193a6f2-9f41-7a7e-8d42-6f8b1e5a7e${String(n).padStart(2, '0')}`;
  return {
    kind: 'delivery',
    id: `${eventId}:plugin:auto-tag`,
    eventId,
    event: 'document.updated',
    handler: 'plugin:auto-tag',
    pluginDisplayName: 'Auto-tag',
    subjectKind: 'document',
    documentId: `0193a6f2-9f41-7a7e-8d42-6f8b1e5a7d${String(n).padStart(2, '0')}`,
    title: `Contract ${String(n)}`,
    reason: 'POST https://books.example/api/bills answered 503',
    tries: 5,
    failedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    gaveUp: false,
    ...fields,
  };
};

const listDeliveries = 'GET /api/v1/system/queues/event-deliveries/failed';
const retryDelivery = (id: string) =>
  `POST /api/v1/system/queues/event-deliveries/failed/${encodeURIComponent(id)}/retry`;

const pageOf = (
  items: (FailedJobItem | FailedDeliveryItem)[],
  total = items.length,
  nextCursor: string | null = null,
) => ({
  status: 200,
  body: { items, nextCursor, total },
});

const queues = (
  thumbnailsFailed: number,
  reachable = true,
  deliveriesFailed = 0,
): SystemQueues => ({
  queues: [
    {
      queue: 'thumbnails',
      reachable,
      waiting: reachable ? 0 : null,
      running: reachable ? 0 : null,
      failed: reachable ? thumbnailsFailed : null,
    },
    { queue: 'file-texts', reachable, waiting: 0, running: 0, failed: 0 },
    {
      queue: 'event-deliveries',
      reachable: true,
      waiting: 0,
      running: null,
      failed: deliveriesFailed,
    },
  ],
  plugins: [],
  errorReports: { on: false, host: null },
  metrics: { on: false, port: null },
});

/** Renders the box and the table with failed thumbnails, and opens their panel from the row. */
async function openThumbnails(failed = 1) {
  render(
    <SystemWork
      things={[
        { kind: 'failed', queue: 'thumbnails', text: `${String(failed)} failed in Thumbnails` },
      ]}
      queues={queues(failed)}
    >
      <p>Status</p>
    </SystemWork>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'See failed Thumbnails' }));
  return screen.getByRole('dialog', { name: 'Failed · Thumbnails' });
}

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('the failed items panel', () => {
  it('lists each failed item with its document, version, tries, when, reason and “Gave up for good”', async () => {
    answer(listThumbnails, pageOf([itemOf(1, { gaveUp: true }), itemOf(2, { tries: 1 })]));
    const panel = await openThumbnails(2);

    expect(await within(panel).findByText('2 failed, newest first')).toBeDefined();
    const [first, second] = within(panel).getAllByRole('listitem');
    const link = within(first as HTMLElement).getByRole('link', { name: 'Invoice 1' });
    expect(link.getAttribute('href')).toBe(`/?document=${itemOf(1).documentId}`);
    expect(first?.textContent).toContain('Version v2 · 5 tries · 2 hours ago');
    expect(within(first as HTMLElement).getByText('Gave up for good')).toBeDefined();
    expect(within(first as HTMLElement).getByText('Could not draw page 1').tagName).toBe('PRE');
    expect(second?.textContent).toContain('Version v2 · 1 try');
    expect(within(second as HTMLElement).queryByText('Gave up for good')).toBeNull();
    expect(
      within(panel).getByText(
        'Failed items are kept 30 days, then cleaned up. Retry gives an item 5 fresh tries and clears “gave up”.',
      ),
    ).toBeDefined();
  });

  it('opens from “See and retry” in the box too', async () => {
    answer(listThumbnails, pageOf([itemOf(1)]));
    render(
      <SystemWork
        things={[{ kind: 'failed', queue: 'thumbnails', text: '1 failed in Thumbnails' }]}
        queues={queues(1)}
      >
        <p>Status</p>
      </SystemWork>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'See and retry' }));

    const panel = screen.getByRole('dialog', { name: 'Failed · Thumbnails' });
    expect(await within(panel).findByText('Invoice 1')).toBeDefined();
  });

  it('never opens a row while the queue server can’t be reached', () => {
    render(
      <SystemWork things={[]} queues={queues(0, false)}>
        <p>Status</p>
      </SystemWork>,
    );

    expect(screen.queryByRole('button', { name: 'See failed Thumbnails' })).toBeNull();
    expect(screen.getAllByText('Can’t reach the queue server')).toHaveLength(2);
  });

  it('shows more, saying how many more there are', async () => {
    const firstPage = Array.from({ length: 50 }, (_, n) => itemOf(n));
    answer(listThumbnails, pageOf(firstPage, 52, 'next-page'));
    answer(`${listThumbnails}?cursor=next-page`, pageOf([itemOf(50), itemOf(51)], 52));
    const panel = await openThumbnails(52);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Show more (2 more)' }));

    await waitFor(() => {
      expect(within(panel).getAllByRole('listitem')).toHaveLength(52);
    });
    expect(within(panel).queryByRole('button', { name: /Show more/u })).toBeNull();
  });

  it('says “Nothing failed.” when the list is empty', async () => {
    answer(listThumbnails, pageOf([]));
    const panel = await openThumbnails(0);

    expect(await within(panel).findByText('Nothing failed.')).toBeDefined();
    expect(within(panel).queryByRole('button', { name: 'Retry all failed' })).toBeNull();
  });

  it('retries one item: it leaves the list and a toast names it', async () => {
    const one = itemOf(1);
    answer(listThumbnails, pageOf([one, itemOf(2)]));
    answer(retryOf(one.id), { status: 204 });
    const panel = await openThumbnails(2);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry Invoice 1' }));

    expect((await screen.findByRole('status')).textContent).toContain('Retrying “Invoice 1”');
    expect(within(panel).queryByText('Invoice 1')).toBeNull();
    expect(within(panel).getByText('1 failed, newest first')).toBeDefined();
  });

  it('reloads the list when an item is no longer failed', async () => {
    const one = itemOf(1);
    answer(listThumbnails, pageOf([one, itemOf(2)]), pageOf([itemOf(2)]));
    answer(retryOf(one.id), { status: 409, body: { code: 'no_longer_failed' } });
    const panel = await openThumbnails(2);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry Invoice 1' }));

    expect((await screen.findByRole('alert')).textContent).toContain('No longer failed');
    await waitFor(() => {
      expect(within(panel).queryByText('Invoice 1')).toBeNull();
    });
    expect(api.calls.filter((call) => call === listThumbnails)).toHaveLength(2);
  });

  it('asks before retrying all, and toasts how many it retried and skipped', async () => {
    answer(listThumbnails, pageOf([itemOf(1), itemOf(2), itemOf(3)]), pageOf([]));
    answer(retryAll, { status: 200, body: { retried: 2, skipped: 1 } });
    const panel = await openThumbnails(3);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry all failed' }));
    const asked = screen.getByRole('alertdialog', { name: 'Retry 3 failed?' });
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
    expect(api.calls).not.toContain(retryAll);

    await userEvent.click(within(panel).getByRole('button', { name: 'Retry all failed' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog', { name: 'Retry 3 failed?' })).getByRole('button', {
        name: 'Retry all',
      }),
    );

    expect((await screen.findByRole('status')).textContent).toContain('Retried 2, skipped 1');
    expect(await within(panel).findByText('Nothing failed.')).toBeDefined();
  });

  it('turns Retry and Retry all off when the queue server can’t be reached', async () => {
    const one = itemOf(1);
    answer(listThumbnails, pageOf([one]));
    answer(retryOf(one.id), { status: 503, body: { code: 'queue_server_unreachable' } });
    const panel = await openThumbnails(1);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry Invoice 1' }));

    expect(
      await within(panel).findByText('Can’t reach the queue server, so Retry is off.'),
    ).toBeDefined();
    for (const name of ['Retry Invoice 1', 'Retry all failed']) {
      expect(within(panel).getByRole('button', { name }).getAttribute('aria-disabled')).toBe(
        'true',
      );
    }
    expect(within(panel).getByText('Invoice 1')).toBeDefined();
  });

  it('says Retry is off at once when the list can’t be read from the queue server', async () => {
    answer(listThumbnails, { status: 503, body: { code: 'queue_server_unreachable' } });
    const panel = await openThumbnails(1);

    expect(
      await within(panel).findByText('Can’t reach the queue server, so Retry is off.'),
    ).toBeDefined();
  });
});

/** Renders the table with failed event deliveries, and opens their panel from the row. */
async function openDeliveries(failed = 1) {
  render(
    <SystemWork
      things={[
        {
          kind: 'failed',
          queue: 'event-deliveries',
          text: `${String(failed)} failed in Event deliveries`,
        },
      ]}
      queues={queues(0, true, failed)}
    >
      <p>Status</p>
    </SystemWork>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'See failed Event deliveries' }));
  return screen.getByRole('dialog', { name: 'Failed · Event deliveries' });
}

describe('the failed event deliveries panel', () => {
  it('lists each delivery with its document, “For <handler> · <event> · …”, error and “Gave up for good”, and warns of the order', async () => {
    answer(
      listDeliveries,
      pageOf([
        deliveryOf(1, { gaveUp: true, tries: 1 }),
        deliveryOf(2, {
          handler: 'thumbnail',
          pluginDisplayName: null,
          id: 'x:thumbnail',
        }),
        deliveryOf(3, {
          subjectKind: 'folder',
          documentId: null,
          title: null,
          event: 'folder.created',
        }),
        deliveryOf(4, { documentId: null, title: null }),
      ]),
    );
    const panel = await openDeliveries(4);

    expect(await within(panel).findByText('4 failed, newest first')).toBeDefined();
    const [first, second, third, fourth] = within(panel).getAllByRole('listitem');
    const link = within(first as HTMLElement).getByRole('link', { name: 'Contract 1' });
    expect(link.getAttribute('href')).toBe(`/?document=${deliveryOf(1).documentId ?? ''}`);
    expect(first?.textContent).toContain('For Auto-tag · document.updated · 1 try · 2 hours ago');
    expect(within(first as HTMLElement).getByText('Gave up for good')).toBeDefined();
    expect(
      within(first as HTMLElement).getByText('POST https://books.example/api/bills answered 503')
        .tagName,
    ).toBe('PRE');
    expect(second?.textContent).toContain('For Thumbnails · document.updated · 5 tries');
    expect(within(second as HTMLElement).queryByText('Gave up for good')).toBeNull();
    expect(within(third as HTMLElement).queryByRole('link')).toBeNull();
    expect(third?.textContent).toContain('A folder');
    expect(third?.textContent).toContain('For Auto-tag · folder.created');
    expect(fourth?.textContent).toContain('A document no longer here');
    expect(
      within(panel).getByText(
        'Failed items are kept 30 days, then cleaned up. Retry gives an item 5 fresh tries and clears “gave up”; a retried delivery may arrive after newer events.',
      ),
    ).toBeDefined();
  });

  it('opens from “See and retry” in the box', async () => {
    answer(listDeliveries, pageOf([deliveryOf(1)]));
    render(
      <SystemWork
        things={[
          { kind: 'failed', queue: 'event-deliveries', text: '1 failed in Event deliveries' },
        ]}
        queues={queues(0, true, 1)}
      >
        <p>Status</p>
      </SystemWork>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'See and retry' }));

    const panel = screen.getByRole('dialog', { name: 'Failed · Event deliveries' });
    expect(await within(panel).findByText('Contract 1')).toBeDefined();
  });

  it('retries one delivery: it leaves the list and a toast names its document', async () => {
    const one = deliveryOf(1);
    answer(listDeliveries, pageOf([one, deliveryOf(2)]));
    answer(retryDelivery(one.id), { status: 204 });
    const panel = await openDeliveries(2);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry Contract 1' }));

    expect((await screen.findByRole('status')).textContent).toContain('Retrying “Contract 1”');
    expect(within(panel).queryByText('Contract 1')).toBeNull();
  });

  it('toasts “Can’t retry: <plugin> is off” when its plugin isn’t on, and the delivery stays', async () => {
    const off = deliveryOf(1);
    const held = deliveryOf(2, { id: 'y:plugin:relic', pluginDisplayName: 'Relic' });
    answer(listDeliveries, pageOf([off, held]));
    answer(retryDelivery(off.id), {
      status: 409,
      body: {
        code: 'delivery_plugin_off',
        plugin: { name: 'auto-tag', displayName: 'Auto-tag', standing: 'off' },
      },
    });
    answer(retryDelivery(held.id), {
      status: 409,
      body: {
        code: 'delivery_plugin_off',
        plugin: { name: 'relic', displayName: 'Relic', standing: 'held_off' },
      },
    });
    const panel = await openDeliveries(2);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry Contract 1' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Can’t retry: Auto-tag is off',
    );
    expect(within(panel).getByText('Contract 1')).toBeDefined();
    expect(within(panel).getByText('2 failed, newest first')).toBeDefined();
    expect(api.calls.filter((call) => call === listDeliveries)).toHaveLength(1);

    await userEvent.click(within(panel).getByRole('button', { name: 'Retry Contract 2' }));
    await waitFor(() => {
      expect(screen.getAllByRole('alert').map(({ textContent }) => textContent)).toContainEqual(
        expect.stringContaining('Can’t retry: Relic is held off'),
      );
    });
  });

  it('says before retrying all that deliveries for a plugin that isn’t on are skipped', async () => {
    answer(listDeliveries, pageOf([deliveryOf(1), deliveryOf(2)]), pageOf([deliveryOf(2)]));
    answer('POST /api/v1/system/queues/event-deliveries/retry-failed', {
      status: 200,
      body: { retried: 1, skipped: 1 },
    });
    const panel = await openDeliveries(2);

    await userEvent.click(await within(panel).findByRole('button', { name: 'Retry all failed' }));
    const asked = screen.getByRole('alertdialog', { name: 'Retry 2 failed?' });
    expect(asked.textContent).toContain(
      'Deliveries for a plugin that is off or held off are skipped.',
    );
    await userEvent.click(within(asked).getByRole('button', { name: 'Retry all' }));

    expect((await screen.findByRole('status')).textContent).toContain('Retried 1, skipped 1');
  });
});
