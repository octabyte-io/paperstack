import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Calendar, type CalendarDay, type CalendarTime } from './calendar';

afterEach(cleanup);

/** The calendar with its time box, as the date and time use shows it. */
function showCalendarWithTime(day: CalendarDay | null, time: CalendarTime | null) {
  const onSave = vi.fn<(day: CalendarDay, time: CalendarTime) => void>();
  const onClear = vi.fn<() => void>();
  const onClose = vi.fn<() => void>();
  render(
    <Calendar
      value={day}
      locale="en-GB"
      time={{ value: time, zone: 'Central European Time', onSave }}
      onClear={onClear}
      onClose={onClose}
    />,
  );
  return { onSave, onClear, onClose, user: userEvent.setup() };
}

function timeBox(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Time' });
}

function saveButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Save' });
}

describe('the calendar with a time box', () => {
  it('reports nothing when a day is picked, then the day, hours and minutes on Save', async () => {
    const { user, onSave } = showCalendarWithTime(null, null);
    await user.click(screen.getByRole('button', { name: 'Previous month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.type(screen.getByRole('textbox', { name: 'Type a date' }), '12/03/2026{Enter}');
    await user.type(timeBox(), '09:30');
    expect(onSave).not.toHaveBeenCalled();
    expect(
      within(screen.getByRole('gridcell', { selected: true }))
        .getByRole('button')
        .getAttribute('aria-label'),
    ).toBe('Thursday, 12 March 2026');

    await user.click(saveButton());

    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      { year: 2026, month: 3, day: 12 },
      { hours: 9, minutes: 30 },
    );
  });

  it('picks a clicked day only for Save, keeping the time it shows', async () => {
    const { user, onSave } = showCalendarWithTime(
      { year: 2026, month: 3, day: 12 },
      { hours: 9, minutes: 5 },
    );
    expect(timeBox().value).toBe('09:05');
    await user.click(screen.getByRole('button', { name: 'Friday, 13 March 2026' }));
    expect(onSave).not.toHaveBeenCalled();

    await user.click(saveButton());

    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      { year: 2026, month: 3, day: 13 },
      { hours: 9, minutes: 5 },
    );
  });

  it('saves with Enter in the time box', async () => {
    const { user, onSave } = showCalendarWithTime({ year: 2026, month: 3, day: 12 }, null);
    await user.type(timeBox(), '7:45{Enter}');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      { year: 2026, month: 3, day: 12 },
      { hours: 7, minutes: 45 },
    );
  });

  it('reports nothing on Cancel or Esc', async () => {
    const { user, onSave, onClose } = showCalendarWithTime(
      { year: 2026, month: 3, day: 12 },
      { hours: 9, minutes: 30 },
    );
    await user.click(screen.getByRole('button', { name: 'Friday, 13 March 2026' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.type(timeBox(), '{Escape}');

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the time zone label it is given', () => {
    showCalendarWithTime(null, null);
    expect(screen.getByText('Central European Time')).toBeDefined();
  });

  it('takes no seconds', async () => {
    const { user, onSave } = showCalendarWithTime({ year: 2026, month: 3, day: 12 }, null);
    await user.type(timeBox(), '09:30:15');
    expect(timeBox().value).toBe('09:30');
    await user.click(saveButton());
    expect(onSave).toHaveBeenCalledExactlyOnceWith(
      { year: 2026, month: 3, day: 12 },
      { hours: 9, minutes: 30 },
    );
  });

  it('refuses a time that does not exist and saves nothing until a day and time are given', async () => {
    const { user, onSave } = showCalendarWithTime(null, null);
    await user.type(timeBox(), '25:10');
    expect(screen.getByText('Enter a time like 09:30.')).toBeDefined();
    expect(timeBox().getAttribute('aria-invalid')).toBe('true');
    await user.click(saveButton());
    await user.clear(timeBox());
    await user.type(timeBox(), '09:30');
    await user.click(saveButton());
    expect(onSave).not.toHaveBeenCalled();
  });
});
