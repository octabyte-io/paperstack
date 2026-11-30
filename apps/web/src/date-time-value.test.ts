import { describe, expect, it } from 'vitest';
import { momentOf, momentValue, showMoment, timeZoneName } from './date-time-value';

const twelfthOfMarch = { year: 2026, month: 3, day: 12 };

describe('a date and time value', () => {
  it.each([
    ['Europe/Berlin', '2026-03-12T08:30:00.000Z'],
    ['America/New_York', '2026-03-12T13:30:00.000Z'],
    ['Asia/Kolkata', '2026-03-12T04:00:00.000Z'],
    ['UTC', '2026-03-12T09:30:00.000Z'],
  ])('reads 09:30 on 12 March 2026 in %s as %s', (timeZone, sent) => {
    expect(momentValue(twelfthOfMarch, { hours: 9, minutes: 30 }, timeZone)).toBe(sent);
  });

  it('reads a time on the day the clocks change with the offset of that time', () => {
    const changeDay = { year: 2026, month: 3, day: 29 };
    expect(momentValue(changeDay, { hours: 1, minutes: 30 }, 'Europe/Berlin')).toBe(
      '2026-03-29T00:30:00.000Z',
    );
    expect(momentValue(changeDay, { hours: 3, minutes: 30 }, 'Europe/Berlin')).toBe(
      '2026-03-29T01:30:00.000Z',
    );
  });

  it('gives the day and time a moment falls on in the viewer’s time zone', () => {
    expect(momentOf('2026-03-12T23:30:00.000Z', 'Europe/Berlin')).toEqual({
      day: { year: 2026, month: 3, day: 13 },
      time: { hours: 0, minutes: 30 },
    });
    expect(momentOf('not a moment')).toBeNull();
  });

  it('shows the moment in full in the viewer’s locale and time zone', () => {
    const value = '2026-03-12T08:30:00.000Z';
    expect(showMoment(value, { locale: 'en-US', timeZone: 'Europe/Berlin' })).toBe(
      'Mar 12, 2026, 9:30 AM',
    );
    expect(showMoment(value, { locale: 'en-US', timeZone: 'America/New_York' })).toBe(
      'Mar 12, 2026, 4:30 AM',
    );
    expect(showMoment(value, { locale: 'en-GB', timeZone: 'Asia/Tokyo' })).toBe(
      '12 Mar 2026, 17:30',
    );
  });

  it('names the viewer’s time zone', () => {
    expect(timeZoneName({ locale: 'en-US', timeZone: 'America/New_York' })).toBe('Eastern Time');
    expect(timeZoneName({ locale: 'en-US', timeZone: 'UTC' })).toBe('Coordinated Universal Time');
  });
});
