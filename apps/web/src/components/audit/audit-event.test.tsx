// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntryEvent, HandlerLine, KeptEvent } from '@/audit-event';
import type { AuditEntry } from '@/audit-entry';
import type { paths } from '@/lib/api/schema.gen';
import { AuditEntryDetails } from './audit-entry-details';

/** What the fake api answers for the single entry: the entry with this event. */
const answer = vi.hoisted(() => ({ event: null as EntryEvent }));
/** The addresses the fake api was asked for. */
const asked = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        asked.push(url.pathname);
        return Promise.resolve(Response.json({ ...uploaded, event: answer.event }));
      },
    }),
}));

const uploaded: AuditEntry = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a2',
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'document.uploaded',
  doer: {
    kind: 'person',
    userId: 'u2',
    name: 'Sara Hill',
    email: 'sara@harborpine.example',
    pluginName: null,
    pluginVersion: null,
  },
  subject: { kind: 'document', id: 'd1', name: 'Invoice March.pdf' },
  details: {},
  causedBy: null,
  startedCount: 0,
  ip: '203.0.113.5',
  userAgent: null,
  browser: null,
  os: null,
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

const eventId = '0190a1b2-c3d4-7e5f-8a9b-0000000000e1';

/** A stored `document.created` event of `uploaded`, delivered to both handlers. */
const delivered: KeptEvent = {
  kept: true,
  id: eventId,
  name: 'document.created',
  version: 1,
  happenedAt: uploaded.happenedAt,
  organizationId: '0190a1b2-c3d4-7e5f-8a9b-0000000000f1',
  doer: { kind: 'person', userId: 'u2', pluginName: null },
  subject: { kind: 'document', id: 'd1' },
  auditEntryId: uploaded.id,
  data: { versionId: '0190a1b2-c3d4-7e5f-8a9b-0000000000b1', folderId: null },
  status: 'delivered',
  savedAt: uploaded.happenedAt,
  finishedAt: '2026-10-17T15:38:14.000Z',
  keptUntil: '2026-11-16T15:38:14.000Z',
  handlers: [
    {
      name: 'search-text',
      displayName: null,
      state: 'done',
      tries: [{ at: '2026-10-17T15:38:13.000Z', error: null }],
      nextTryAt: null,
      lastError: null,
      gaveUp: false,
    },
    {
      name: 'thumbnail',
      displayName: null,
      state: 'done',
      tries: [{ at: '2026-10-17T15:38:14.000Z', error: null }],
      nextTryAt: null,
      lastError: null,
      gaveUp: false,
    },
  ],
};

const valkeyDown = 'Could not reach Valkey (connect ECONNREFUSED)';

/** `delivered`, with the thumbnail handler trying again after two failed tries. */
const tryingAgain: KeptEvent = {
  ...delivered,
  status: 'trying_again',
  finishedAt: null,
  keptUntil: null,
  handlers: [
    delivered.handlers[0] as HandlerLine,
    {
      name: 'thumbnail',
      displayName: null,
      state: 'trying_again',
      tries: [
        { at: '2026-10-17T15:38:13.000Z', error: valkeyDown },
        { at: '2026-10-17T15:38:43.000Z', error: valkeyDown },
      ],
      nextTryAt: '2026-10-17T15:39:43.000Z',
      lastError: valkeyDown,
      gaveUp: false,
    },
  ],
};

/** `delivered`, with the thumbnail handler given up after 5 failed tries. */
const failed: KeptEvent = {
  ...delivered,
  status: 'failed',
  handlers: [
    delivered.handlers[0] as HandlerLine,
    {
      name: 'thumbnail',
      displayName: null,
      state: 'failed',
      tries: [13, 43, 103, 223, 463].map((second, index) => ({
        at: new Date(Date.parse('2026-10-17T15:38:00.000Z') + second * 1000).toISOString(),
        error: index === 4 ? 'The try took longer than 30 seconds' : valkeyDown,
      })),
      nextTryAt: null,
      lastError: 'The try took longer than 30 seconds',
      gaveUp: false,
    },
  ],
};

/** `delivered`, also heard by a plugin that gave up on it. */
const pluginGaveUp: KeptEvent = {
  ...delivered,
  status: 'failed',
  handlers: [
    ...delivered.handlers,
    {
      name: 'plugin:auto-tag',
      displayName: 'Auto-tag by file type',
      state: 'failed',
      tries: [{ at: '2026-10-17T15:38:13.000Z', error: 'Missing the tags:write scope' }],
      nextTryAt: null,
      lastError: 'Missing the tags:write scope',
      gaveUp: true,
    },
  ],
};

const panel = () => screen.getByTestId('panel');

/** Opens `uploaded` in the details panel, the api answering it with `event`. */
async function openWith(event: EntryEvent) {
  answer.event = event;
  render(
    <div data-testid="panel">
      <AuditEntryDetails entry={uploaded} onJump={vi.fn()} onOpenEntry={vi.fn()} />
    </div>,
  );
  // The entry's own facts are there at once; the event part follows the single entry's answer.
  await within(panel()).findByText('Who');
  await vi.waitFor(() => {
    expect(asked).toContain(`/api/v1/audit-entries/${uploaded.id}`);
  });
}

/** The "Event it sent" part, once it has loaded. */
const eventPart = () => within(panel()).findByRole('region', { name: 'Event it sent' });

/** The text of the part's line named `name` (its value cell). */
const fact = (part: HTMLElement, name: string) =>
  within(part).getByText(name, { selector: 'dt' }).nextElementSibling?.textContent;

/** The line of the handler shown as `label`. */
const handlerLine = (part: HTMLElement, label: string) =>
  within(part).getByRole('listitem', { name: label });

beforeEach(() => {
  asked.length = 0;
});

afterEach(cleanup);

describe('the event part of an audit entry’s details panel', () => {
  it('shows a delivered event: its status, facts and one plain line per handler', async () => {
    await openWith(delivered);
    const part = await eventPart();

    expect(within(part).getByText('Delivered')).toBeTruthy();
    expect(within(part).getByText('Delivered to everything that listens for it.')).toBeTruthy();
    expect(fact(part, 'Event')).toBe('document.created');
    expect(fact(part, 'Version')).toBe('1');
    expect(fact(part, 'Saved')).toMatch(/2026.*\d{1,2}:\d{2}:\d{2}/);
    expect(fact(part, 'Kept until')).toMatch(/2026.*\d{1,2}:\d{2}:\d{2}/);
    expect(fact(part, 'Kept until')).not.toBe(fact(part, 'Saved'));
    expect(fact(part, 'Event id')).toContain(eventId);
    expect(within(part).getByRole('button', { name: 'Copy event id' })).toBeTruthy();

    expect(handlerLine(part, 'Search text').textContent).toContain('search-text');
    expect(handlerLine(part, 'Search text').textContent).toContain('Done');
    expect(handlerLine(part, 'Thumbnail').textContent).toContain('thumbnail');
    expect(handlerLine(part, 'Thumbnail').textContent).toContain('Done');
    expect(within(part).queryByRole('list', { name: /tries/ })).toBeNull();
  });

  it('comes after "What changed" and before "From where"', async () => {
    await openWith(delivered);
    const part = await eventPart();
    const fromWhere = within(panel()).getByText('From where');

    expect(part.compareDocumentPosition(fromWhere) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says an event is waiting until it is delivered', async () => {
    await openWith({
      ...delivered,
      status: 'waiting',
      finishedAt: null,
      keptUntil: null,
      handlers: [],
    });
    const part = await eventPart();

    expect(within(part).getByText('Waiting')).toBeTruthy();
    expect(within(part).getByText('Waiting for the worker to deliver it.')).toBeTruthy();
    expect(fact(part, 'Kept until')).toBe('Until it is delivered');
  });

  it('says a handler not tried yet is waiting', async () => {
    await openWith({
      ...delivered,
      status: 'waiting',
      finishedAt: null,
      keptUntil: null,
      handlers: delivered.handlers.map((line) => ({ ...line, state: 'waiting', tries: [] })),
    });
    const part = await eventPart();

    expect(handlerLine(part, 'Thumbnail').textContent).toContain('Not tried yet');
  });

  it('shows the try-by-try time line only for a handler that is trying again', async () => {
    await openWith(tryingAgain);
    const part = await eventPart();

    expect(within(part).getByText('Trying again')).toBeTruthy();
    expect(within(part).getByText('A try failed; the worker will try again.')).toBeTruthy();
    const thumbnail = handlerLine(part, 'Thumbnail');
    expect(thumbnail.textContent).toContain('Try 2 of 5 failed');
    const tries = within(thumbnail).getByRole('list', { name: 'Thumbnail tries' });
    const steps = within(tries).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringMatching(new RegExp(`^Try 1 failed.*${valkeyDown.replace(/[()]/g, '\\$&')}$`)),
      expect.stringMatching(/^Try 2 failed/),
      expect.stringMatching(/^Next try/),
    ]);
    expect(within(handlerLine(part, 'Search text')).queryByRole('list')).toBeNull();
  });

  it('shows a handler that gave up with its last error and its time line', async () => {
    await openWith(failed);
    const part = await eventPart();

    expect(within(part).getByText('Failed')).toBeTruthy();
    expect(
      within(part).getByText('At least one listener gave up, or failed all 5 of its tries.'),
    ).toBeTruthy();
    const thumbnail = handlerLine(part, 'Thumbnail');
    expect(thumbnail.textContent).toContain('Failed after 5 tries');
    expect(
      within(thumbnail).getByText('Last error: The try took longer than 30 seconds'),
    ).toBeTruthy();
    const tries = within(thumbnail).getByRole('list', { name: 'Thumbnail tries' });
    expect(within(tries).getAllByRole('listitem')).toHaveLength(5);
    expect(within(handlerLine(part, 'Search text')).queryByRole('list')).toBeNull();
  });

  it('says a handler no longer in PaperStack was removed, with no time line', async () => {
    await openWith({
      ...delivered,
      handlers: delivered.handlers.map((line) =>
        line.name === 'thumbnail'
          ? {
              ...line,
              state: 'dropped',
              tries: [{ at: '2026-10-17T15:38:13.000Z', error: valkeyDown }],
              lastError: valkeyDown,
            }
          : line,
      ),
    });
    const part = await eventPart();

    expect(within(part).getByText('Delivered')).toBeTruthy();
    const thumbnail = handlerLine(part, 'Thumbnail');
    expect(thumbnail.textContent).toContain('Removed from PaperStack');
    expect(within(thumbnail).queryByRole('list')).toBeNull();
    expect(within(thumbnail).queryByText(/Last error/)).toBeNull();
  });

  it('names a plugin’s line by the plugin’s display name, beside its fixed handler name', async () => {
    await openWith(pluginGaveUp);
    const part = await eventPart();

    const line = handlerLine(part, 'Auto-tag by file type');
    expect(line.textContent).toContain('plugin:auto-tag');
    expect(within(part).queryByRole('listitem', { name: 'plugin:auto-tag' })).toBeNull();
  });

  it('shows the reason a plugin gave up, saying it gave up rather than ran out of tries', async () => {
    await openWith(pluginGaveUp);
    const part = await eventPart();

    expect(within(part).getByText('Failed')).toBeTruthy();
    const line = handlerLine(part, 'Auto-tag by file type');
    expect(line.textContent).toContain('Gave up');
    expect(line.textContent).not.toContain('Failed after');
    expect(within(line).getByText('Gave up: Missing the tags:write scope')).toBeTruthy();
    expect(within(line).queryByText(/Last error/)).toBeNull();
  });

  it('says a plugin’s line was dropped when the plugin was turned off before it was done', async () => {
    await openWith({
      ...delivered,
      handlers: [
        ...delivered.handlers,
        {
          name: 'plugin:auto-tag',
          displayName: 'Auto-tag by file type',
          state: 'dropped',
          tries: [],
          nextTryAt: null,
          lastError: null,
          gaveUp: false,
        },
      ],
    });
    const part = await eventPart();

    const line = handlerLine(part, 'Auto-tag by file type');
    expect(line.textContent).toContain('Dropped');
    expect(line.textContent).not.toContain('Removed from PaperStack');
  });

  it('says nothing listens for an event no handler wants, never "Delivered"', async () => {
    await openWith({
      ...delivered,
      name: 'document.updated',
      status: 'nobody_listens',
      handlers: [],
    });
    const part = await eventPart();

    expect(
      within(part).getByText('Saved. Nothing in PaperStack listens for this event yet.'),
    ).toBeTruthy();
    expect(within(part).queryByText(/Delivered/)).toBeNull();
    expect(within(part).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('says an event past its keep is no longer kept, with its name', async () => {
    await openWith({ kept: false, name: 'document.tagged' });
    const part = await eventPart();

    expect(fact(part, 'Event')).toBe('document.tagged');
    expect(within(part).getByText('No longer kept')).toBeTruthy();
    expect(within(part).getByText(/kept 30 days after they are delivered/)).toBeTruthy();
    expect(within(part).queryByText('Show the data')).toBeNull();
  });

  it('shows no event part for an entry whose activity sends none', async () => {
    await openWith(null);
    await vi.waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(within(panel()).queryByText('Event it sent')).toBeNull();
  });

  it('keeps the event’s data folded until "Show the data" is clicked', async () => {
    await openWith(delivered);
    const part = await eventPart();
    const show = within(part).getByRole('button', { name: 'Show the data' });

    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(within(part).queryByText(/"versionId"/)).toBeNull();

    await userEvent.click(show);

    expect(show.getAttribute('aria-expanded')).toBe('true');
    const data = within(part).getByText(/"versionId"/);
    expect(data.textContent).toContain(`"id": "${eventId}"`);
    expect(data.textContent).toContain('"auditEntryId"');
    expect(data.textContent).not.toContain('"status"');
  });

  it('uses the event the entry already holds, asking the api for nothing', async () => {
    answer.event = null;
    render(
      <div data-testid="panel">
        <AuditEntryDetails
          entry={{ ...uploaded, event: delivered } as AuditEntry}
          onJump={vi.fn()}
          onOpenEntry={vi.fn()}
        />
      </div>,
    );

    expect(within(await eventPart()).getByText('Delivered')).toBeTruthy();
    expect(asked).toEqual([]);
  });
});
