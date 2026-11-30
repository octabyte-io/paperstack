import { describe, expect, it } from 'vitest';
import { formatAgo, formatDay, formatMoment } from './time-format';

describe('a moment in words', () => {
  // Sunday Oct 11, 2026, 10:30 AM in New York.
  const now = new Date('2026-10-11T14:30:00Z');
  const newYork = { locale: 'en-US', timeZone: 'America/New_York' };
  const label = (iso: string, place = newYork) => formatMoment(iso, now, place).label;

  it('says Just now for under a minute ago', () => {
    expect(label('2026-10-11T14:29:01Z')).toBe('Just now');
    expect(label('2026-10-11T14:30:00Z')).toBe('Just now');
  });

  it('gives the time for today and yesterday', () => {
    expect(label('2026-10-11T14:29:00Z')).toBe('Today, 10:29 AM');
    expect(label('2026-10-11T14:02:00Z')).toBe('Today, 10:02 AM');
    expect(label('2026-10-11T04:00:00Z')).toBe('Today, 12:00 AM');
    expect(label('2026-10-10T20:21:00Z')).toBe('Yesterday, 4:21 PM');
    expect(label('2026-10-10T04:00:00Z')).toBe('Yesterday, 12:00 AM');
  });

  it('gives month and day for earlier this year, and the year too before that', () => {
    expect(label('2026-10-10T03:59:00Z')).toBe('Oct 9');
    expect(label('2026-10-06T16:00:00Z')).toBe('Oct 6');
    expect(label('2026-01-01T05:00:00Z')).toBe('Jan 1');
    expect(label('2025-12-03T15:00:00Z')).toBe('Dec 3, 2025');
  });

  it('counts days in the viewer’s time zone', () => {
    // 2:00 AM in London is still 9:00 PM the evening before in New York.
    expect(label('2026-10-11T01:00:00Z')).toBe('Yesterday, 9:00 PM');
    expect(label('2026-10-11T01:00:00Z', { locale: 'en-US', timeZone: 'Europe/London' })).toBe(
      'Today, 2:00 AM',
    );
  });

  it('writes dates and times in the viewer’s locale', () => {
    const london = { locale: 'en-GB', timeZone: 'Europe/London' };

    expect(label('2026-10-11T09:02:00Z', london)).toBe('Today, 10:02');
    expect(label('2026-10-06T12:00:00Z', london)).toBe('6 Oct');
    expect(label('2025-12-03T12:00:00Z', london)).toBe('3 Dec 2025');
  });

  it('gives the full date and time for the tooltip', () => {
    expect(formatMoment('2026-10-06T16:00:00Z', now, newYork).full).toBe('Oct 6, 2026, 12:00 PM');
  });
});

describe('how long ago in words', () => {
  const now = new Date('2026-10-11T14:30:00Z');

  it('says just now, then minutes, hours and days ago', () => {
    expect(formatAgo('2026-10-11T14:29:30Z', now)).toBe('just now');
    expect(formatAgo('2026-10-11T14:29:00Z', now)).toBe('1 minute ago');
    expect(formatAgo('2026-10-11T12:15:00Z', now)).toBe('2 hours ago');
    expect(formatAgo('2026-10-08T14:30:00Z', now)).toBe('3 days ago');
  });
});

describe('a calendar day in words', () => {
  // Sunday Oct 11, 2026, 10:30 AM in New York.
  const now = new Date('2026-10-11T14:30:00Z');
  const newYork = { locale: 'en-US', timeZone: 'America/New_York' };

  it('says today and yesterday, as seen in the viewer’s time zone', () => {
    expect(formatDay('2026-10-11', now, newYork)).toBe('today');
    expect(formatDay('2026-10-10', now, newYork)).toBe('yesterday');
    // Already Oct 12 in Auckland.
    expect(formatDay('2026-10-11', now, { locale: 'en-US', timeZone: 'Pacific/Auckland' })).toBe(
      'yesterday',
    );
  });

  it('gives month and day for earlier this year, and the year too before that, in the viewer’s locale', () => {
    expect(formatDay('2026-10-09', now, newYork)).toBe('on Oct 9');
    expect(formatDay('2025-12-03', now, newYork)).toBe('on Dec 3, 2025');
    expect(formatDay('2026-10-09', now, { locale: 'en-GB', timeZone: 'Europe/London' })).toBe(
      'on 9 Oct',
    );
  });
});
