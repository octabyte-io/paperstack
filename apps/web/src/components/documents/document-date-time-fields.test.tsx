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

const startingZone = process.env.TZ;

const vendor: Field = { id: 'f2', name: 'Vendor', type: 'text', documentCount: 0 };
const signedAt: Field = { id: 'f6', name: 'Signed At', type: 'date_time', documentCount: 0 };

/** "Water bill" with Vendor filled in and Signed At at 08:30 UTC on 12 March 2026. */
const signedOnTwelfth = {
  ...invoice,
  values: [...invoice.values, { fieldId: 'f6', value: '2026-03-12T08:30:00.000Z' }],
};

/** The viewer sits in `zone`; today is 12 March 2026 there, so the calendar opens on March. */
function viewerIn(zone: string) {
  process.env.TZ = zone;
  vi.useFakeTimers({ now: new Date('2026-03-12T12:00:00Z'), toFake: ['Date'] });
}

beforeEach(() => {
  fakeScreenWidth(false);
  resetFieldsApi([vendor, signedAt], invoice);
  viewerIn('Europe/Berlin');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  process.env.TZ = startingZone;
});

/** Opens the calendar of Signed At by clicking its value (or "+ Add"). */
async function openCalendar(user: ReturnType<typeof showFieldsCard>) {
  await user.click(await screen.findByRole('button', { name: 'Edit signed at' }));
  return screen.findByRole('grid', { name: 'March 2026' });
}

const timeBox = () => screen.getByRole('textbox', { name: 'Time' });

describe('a date and time value in the Fields card', () => {
  // New York is on summer time from 8 March 2026 (UTC-4), Berlin only from 29 March (UTC+1).
  it('shows the moment in full in a New York viewer’s time zone, never "Today"', async () => {
    viewerIn('America/New_York');
    showFieldsCard(signedOnTwelfth);

    expect(lines(await fieldsCard())).toEqual([
      'Vendor: City Water',
      'Signed At: Mar 12, 2026, 4:30 AM',
    ]);
  });

  it('sends nothing until Save, then 09:30 in Berlin as 08:30 UTC, with Undo', async () => {
    const user = showFieldsCard();

    const grid = await openCalendar(user);
    expect(screen.getByText('Central European Time')).toBeDefined();
    await user.click(within(grid).getByRole('button', { name: 'Thursday, March 12, 2026' }));
    await user.type(timeBox(), '09:30');
    expect(api.sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.queryByRole('grid')).toBeNull();
    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain(
        'Signed At: Mar 12, 2026, 9:30 AM',
      );
    });
    expect(api.sent).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/documents/d1/fields/f6',
        body: { value: '2026-03-12T08:30:00.000Z' },
      },
    ]);
    expect(screen.getByText("Set 'Signed At' to Mar 12, 2026, 9:30 AM")).toBeDefined();
  });

  it('opens on the saved day and time in the viewer’s time zone', async () => {
    const user = showFieldsCard(signedOnTwelfth);

    await openCalendar(user);

    expect(
      within(screen.getByRole('gridcell', { selected: true }))
        .getByRole('button')
        .getAttribute('aria-label'),
    ).toBe('Thursday, March 12, 2026');
    expect(timeBox()).toHaveProperty('value', '09:30');
  });

  it('throws the change away on Cancel or Esc, sending nothing', async () => {
    const user = openQuickLook(signedOnTwelfth);

    const grid = await openCalendar(user);
    await user.click(within(grid).getByRole('button', { name: 'Friday, March 13, 2026' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('grid')).toBeNull();
    });
    await openCalendar(user);
    await user.clear(timeBox());
    await user.type(timeBox(), '11:00{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('grid')).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: /Water bill/u })).toBeTruthy();
    expect(lines(await fieldsCard())).toContain('Signed At: Mar 12, 2026, 9:30 AM');
    expect(api.sent).toEqual([]);
  });

  it('clears with Clear, sending one DELETE, with Undo', async () => {
    api.document = signedOnTwelfth;
    const user = showFieldsCard(signedOnTwelfth);

    await openCalendar(user);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    await waitFor(() => {
      expect(lines(screen.getByRole('region', { name: 'Fields' }))).toContain('Signed At: Add');
    });
    expect(screen.getByText("Cleared 'Signed At'")).toBeDefined();
    expect(api.sent).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1/fields/f6' }]);
  });

  it('puts the moment back and shows the error when the save fails', async () => {
    api.refusal = { status: 500, code: 'internal', detail: 'Something broke.' };
    const user = showFieldsCard(signedOnTwelfth);

    const grid = await openCalendar(user);
    await user.click(within(grid).getByRole('button', { name: 'Friday, March 13, 2026' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toContain("'Signed At' wasn't saved.");
    expect(lines(await fieldsCard())).toContain('Signed At: Mar 12, 2026, 9:30 AM');
  });

  it('shows a Viewer the filled moment with no calendar', async () => {
    showFieldsCard(signedOnTwelfth, false);

    const card = await fieldsCard();
    expect(lines(card)).toEqual(['Vendor: City Water', 'Signed At: Mar 12, 2026, 9:30 AM']);
    expect(within(card).queryByRole('button')).toBeNull();
  });
});
