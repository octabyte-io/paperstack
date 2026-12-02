// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Field } from '@/field-list';
import { fieldsApi as api, resetFieldsApi } from '@/testing/fields-api';
import { fieldsCard, invoice, lines, openQuickLook, showFieldsCard } from '@/testing/fields-panel';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/fields-api')).fakeFieldsClient,
}));

const vendor: Field = { id: 'f2', name: 'Vendor', type: 'text', documentCount: 0 };
const dueDate: Field = { id: 'f5', name: 'Due Date', type: 'date', documentCount: 0 };

/** "Water bill" with Vendor filled in and Due Date on 12 March 2026. */
const dueOnTwelfth = {
  ...invoice,
  values: [...invoice.values, { fieldId: 'f5', value: '2026-03-12' }],
};

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([vendor, dueDate], invoice);
  // Today is 12 March 2026 for the viewer, so the calendar opens on March.
  vi.useFakeTimers({ now: new Date('2026-03-12T10:00:00'), toFake: ['Date'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens the calendar of Due Date by clicking its value (or "+ Add"). */
async function openCalendar(user: ReturnType<typeof showFieldsCard>) {
  await user.click(await screen.findByRole('button', { name: 'Edit due date' }));
  return screen.findByRole('grid', { name: 'March 2026' });
}

/** The toast's Undo button for the note saying `text`. */
async function undoOf(text: string) {
  const toast = (await screen.findByText(text)).closest('[role="status"]');
  if (!(toast instanceof HTMLElement)) throw new Error('No toast');
  return within(toast).getByRole('button', { name: 'Undo' });
}

describe('a date value in the Fields card', () => {
  it('shows the saved day in full in the viewer’s locale, even when it is today', async () => {
    showFieldsCard(dueOnTwelfth);

    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water', 'Due Date: Mar 12, 2026']);
  });

  it('saves a clicked day at once with one PUT, with Undo', async () => {
    const user = showFieldsCard();

    const grid = await openCalendar(user);
    await user.click(within(grid).getByRole('button', { name: 'Thursday, March 12, 2026' }));

    expect(screen.queryByRole('grid')).toBeNull();
    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain(
        'Due Date: Mar 12, 2026',
      );
    });
    expect(api.sent).toEqual([
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f5', body: { value: '2026-03-12' } },
    ]);

    await user.click(await undoOf("Set 'Due Date' to Mar 12, 2026"));

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain('Due Date: Add');
    });
    expect(api.sent.slice(1)).toEqual([
      { method: 'DELETE', path: '/api/v1/documents/d1/fields/f5' },
    ]);
  });

  it('saves Today and a typed day the same way', async () => {
    const user = showFieldsCard();

    await openCalendar(user);
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await screen.findByText("Set 'Due Date' to Mar 12, 2026");
    await openCalendar(user);
    await user.type(screen.getByRole('textbox', { name: 'Type a date' }), '2031-07-01{Enter}');

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain(
        'Due Date: Jul 1, 2031',
      );
    });
    expect(api.sent.map((sent) => sent.body)).toEqual([
      { value: '2026-03-12' },
      { value: '2031-07-01' },
    ]);
  });

  it('clears with Clear, sending one DELETE, with Undo putting the day back', async () => {
    api.document = dueOnTwelfth;
    const user = showFieldsCard(dueOnTwelfth);

    await openCalendar(user);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await user.click(await undoOf("Cleared 'Due Date'"));
    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain(
        'Due Date: Mar 12, 2026',
      );
    });
    expect(api.sent).toEqual([
      { method: 'DELETE', path: '/api/v1/documents/d1/fields/f5' },
      { method: 'PUT', path: '/api/v1/documents/d1/fields/f5', body: { value: '2026-03-12' } },
    ]);
  });

  it('closes on Esc without saving, keeping the panel open', async () => {
    const user = openQuickLook(dueOnTwelfth);

    await openCalendar(user);
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('grid')).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: /Water bill/u })).toBeTruthy();
    expect(lines(await fieldsCard())).toContain('Due Date: Mar 12, 2026');
    expect(api.sent).toEqual([]);
  });

  it('puts the day back and shows the error when the save fails', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Something broke.' };
    const user = showFieldsCard(dueOnTwelfth);

    const grid = await openCalendar(user);
    await user.click(within(grid).getByRole('button', { name: 'Friday, March 13, 2026' }));

    expect((await screen.findByRole('alert')).textContent).toContain("'Due Date' wasn't saved.");
    expect(lines(await fieldsCard())).toContain('Due Date: Mar 12, 2026');
  });

  it('says "This field was deleted" and drops the field when the api no longer has it', async () => {
    api.refusal = {
      status: 404,
      code: 'field_not_found',
      detail: 'This field does not exist or you cannot see it.',
    };
    const user = showFieldsCard();

    const grid = await openCalendar(user);
    await user.click(within(grid).getByRole('button', { name: 'Friday, March 13, 2026' }));

    expect((await screen.findByRole('alert')).textContent).toContain('This field was deleted');
    expect(lines(await fieldsCard())).toEqual(['Vendor: City Water']);
  });

  it('shows a Viewer the filled date with no calendar', async () => {
    showFieldsCard(dueOnTwelfth, false);

    const card = await fieldsCard();
    expect(lines(card)).toEqual(['Vendor: City Water', 'Due Date: Mar 12, 2026']);
    expect(within(card).queryByRole('button')).toBeNull();
  });
});
