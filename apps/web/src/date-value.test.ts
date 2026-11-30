import { afterEach, describe, expect, it, vi } from 'vitest';
import { shortDay, showDay } from './date-value';

const startingZone = process.env.TZ;

afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = startingZone;
});

describe('a date value in words', () => {
  it('shows the day in full in the viewer’s locale, medium style', () => {
    expect(showDay('2026-03-12', 'en-US')).toBe('Mar 12, 2026');
    expect(showDay('2026-03-12', 'en-GB')).toBe('12 Mar 2026');
    expect(showDay('2026-03-12', 'de-DE')).toBe('12.03.2026');
  });

  it.each(['America/New_York', 'Asia/Tokyo', 'Europe/Berlin', 'Pacific/Kiritimati'])(
    'shows 2026-03-12 as 12 March for a viewer in %s',
    (timeZone) => {
      process.env.TZ = timeZone;

      expect(showDay('2026-03-12', 'en-US')).toBe('Mar 12, 2026');
    },
  );

  it('never says Today or Yesterday', () => {
    vi.useFakeTimers({ now: new Date('2026-03-12T10:00:00Z'), toFake: ['Date'] });

    expect(showDay('2026-03-12', 'en-US')).toBe('Mar 12, 2026');
    expect(showDay('2026-03-11', 'en-US')).toBe('Mar 11, 2026');
  });
});

describe('a day in short', () => {
  it('names the day first, then the month, with the year only when it isn’t this year', () => {
    expect(shortDay('2026-01-05', 2026)).toBe('5 Jan');
    expect(shortDay('2025-01-05', 2026)).toBe('5 Jan 2025');
    expect(shortDay('2025-01-05')).toBe('5 Jan 2025');
    expect(shortDay('2026-09-14', 2026)).toBe('14 Sep');
  });
});
