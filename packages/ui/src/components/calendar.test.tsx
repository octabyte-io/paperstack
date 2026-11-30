import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Calendar, type CalendarDay } from './calendar';

const startingZone = process.env.TZ;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  process.env.TZ = startingZone;
});

function showCalendar(value: CalendarDay | null, locale = 'en-GB') {
  const onPick = vi.fn<(day: CalendarDay) => void>();
  const onClear = vi.fn<() => void>();
  const onClose = vi.fn<() => void>();
  render(
    <Calendar value={value} locale={locale} onPick={onPick} onClear={onClear} onClose={onClose} />,
  );
  return { onPick, onClear, onClose, user: userEvent.setup() };
}

function grid(): HTMLElement {
  return screen.getByRole('grid');
}

function daysShown(): number {
  return within(grid()).getAllByRole('button').length;
}

function typeBox(): HTMLElement {
  return screen.getByRole('textbox', { name: 'Type a date' });
}

describe('the month grid', () => {
  it('shows 29 days in February of a leap year and 28 otherwise', () => {
    showCalendar({ year: 2024, month: 2, day: 10 });
    expect(screen.getByRole('grid', { name: 'February 2024' })).toBeDefined();
    expect(daysShown()).toBe(29);
    cleanup();
    showCalendar({ year: 2026, month: 2, day: 10 });
    expect(screen.getByRole('grid', { name: 'February 2026' })).toBeDefined();
    expect(daysShown()).toBe(28);
  });

  it('marks the picked day', () => {
    showCalendar({ year: 2026, month: 3, day: 12 });
    const picked = screen.getByRole('gridcell', { selected: true });
    expect(within(picked).getByRole('button').getAttribute('aria-label')).toBe(
      'Thursday, 12 March 2026',
    );
  });

  it('moves to the previous and next month, across a year', async () => {
    const { user } = showCalendar({ year: 2026, month: 1, day: 15 });
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(grid().getAttribute('aria-label')).toBe('December 2025');
    expect(daysShown()).toBe(31);
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(grid().getAttribute('aria-label')).toBe('February 2026');
  });

  it('starts the week on the viewer’s first day: Monday in Britain, Sunday in the US', () => {
    showCalendar({ year: 2026, month: 3, day: 12 });
    expect(screen.getAllByRole('columnheader')[0]?.getAttribute('abbr')).toBe('Monday');
    cleanup();
    showCalendar({ year: 2026, month: 3, day: 12 }, 'en-US');
    expect(screen.getAllByRole('columnheader')[0]?.getAttribute('abbr')).toBe('Sunday');
  });
});

describe('the keyboard', () => {
  it('moves the focused day with the arrow keys, into the next and previous month', async () => {
    const { user } = showCalendar({ year: 2026, month: 3, day: 30 });
    await user.click(screen.getByRole('button', { name: 'Monday, 30 March 2026' }));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tuesday, 31 March 2026');
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Wednesday, 1 April 2026');
    expect(grid().getAttribute('aria-label')).toBe('April 2026');
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Wednesday, 25 March 2026');
    await user.keyboard('{ArrowDown}{ArrowLeft}');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tuesday, 31 March 2026');
  });

  it('picks the focused day with Enter', async () => {
    const { user, onPick } = showCalendar({ year: 2024, month: 2, day: 28 });
    within(grid()).getByRole('button', { name: 'Wednesday, 28 February 2024' }).focus();
    await user.keyboard('{ArrowRight}{Enter}');
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ year: 2024, month: 2, day: 29 });
  });

  it('closes with Esc without picking', async () => {
    const { user, onPick, onClose } = showCalendar({ year: 2026, month: 3, day: 12 });
    within(grid()).getByRole('button', { name: 'Thursday, 12 March 2026' }).focus();
    await user.keyboard('{ArrowRight}{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('Today and Clear', () => {
  // 10:30 UTC on 12 March 2026 is already 13 March on Kiritimati (UTC+14) and still 12 March
  // in Honolulu (UTC-10): "today" is the viewer's own day.
  it.each([
    { zone: 'Pacific/Kiritimati', day: 13 },
    { zone: 'Pacific/Honolulu', day: 12 },
  ])('Today picks the viewer’s own today in $zone', async ({ zone, day }) => {
    process.env.TZ = zone;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-12T10:30:00Z'));
    const { user, onPick } = showCalendar(null);
    await user.click(screen.getByRole('button', { name: 'Today' }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ year: 2026, month: 3, day });
  });

  it('Clear reports no value', async () => {
    const { user, onClear, onPick } = showCalendar({ year: 2026, month: 3, day: 12 });
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('the type-in box', () => {
  it('reads the typed day back in full and picks it with Enter', async () => {
    const { user, onPick } = showCalendar(null);
    await user.type(typeBox(), '12/03/2026');
    expect(screen.getByText('Thursday, 12 March 2026')).toBeDefined();
    expect(grid().getAttribute('aria-label')).toBe('March 2026');
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ year: 2026, month: 3, day: 12 });
  });

  it('reads the numbers in the viewer’s order, and year-month-day everywhere', async () => {
    const { user } = showCalendar(null, 'en-US');
    await user.type(typeBox(), '3/12/2026');
    expect(screen.getByText('Thursday, March 12, 2026')).toBeDefined();
    await user.clear(typeBox());
    await user.type(typeBox(), '2031-12-03');
    expect(screen.getByText('Wednesday, December 3, 2031')).toBeDefined();
  });

  it.each(['12/03/0999', '12/03/10000'])('refuses the year in %s', async (typed) => {
    const { user, onPick } = showCalendar(null);
    await user.type(typeBox(), `${typed}{Enter}`);
    expect(screen.getByText('Enter a year from 1000 to 9999.')).toBeDefined();
    expect(typeBox().getAttribute('aria-invalid')).toBe('true');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('does not pick a day that does not exist', async () => {
    const { user, onPick } = showCalendar(null);
    await user.type(typeBox(), '29/02/2026{Enter}');
    expect(screen.getByText('That day does not exist.')).toBeDefined();
    expect(onPick).not.toHaveBeenCalled();
    await user.clear(typeBox());
    await user.type(typeBox(), '29/02/2024{Enter}');
    expect(onPick).toHaveBeenCalledExactlyOnceWith({ year: 2024, month: 2, day: 29 });
  });

  it('asks for the viewer’s pattern when the text is not a date', async () => {
    const { user } = showCalendar(null);
    expect(typeBox().getAttribute('placeholder')).toBe('DD/MM/YYYY');
    await user.type(typeBox(), 'next week');
    expect(screen.getByText('Enter a date like 12/03/2026.')).toBeDefined();
  });
});

describe('time zones', () => {
  // The calendar works in plain days, so the day picked is the day reported in any zone.
  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC'])(
    'reports 1 March 2026 as picked in %s',
    async (zone) => {
      process.env.TZ = zone;
      const { user, onPick } = showCalendar({ year: 2026, month: 3, day: 12 });
      await user.click(screen.getByRole('button', { name: 'Sunday, 1 March 2026' }));
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ year: 2026, month: 3, day: 1 });
    },
  );
});
