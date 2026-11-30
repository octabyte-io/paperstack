import { describe, expect, it } from 'vitest';
import { lastActiveWording } from './last-active';

const now = new Date('2026-10-12T14:00:00.000Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const other = (lastActiveAt: string) => ({ current: false, lastActiveAt });

describe('when a browser was last active, in words', () => {
  it('says "Active now" for this browser, however long ago it was last written', () => {
    expect(lastActiveWording({ current: true, lastActiveAt: ago(50) }, now)).toBe('Active now');
  });

  it('says "Active now" for this browser before the viewer clock is known, and nothing for others', () => {
    expect(lastActiveWording({ current: true, lastActiveAt: ago(50) }, undefined)).toBe(
      'Active now',
    );
    expect(lastActiveWording(other(ago(50)), undefined)).toBeUndefined();
  });

  it('says "Active in the last hour" under an hour ago', () => {
    expect(lastActiveWording(other(ago(0)), now)).toBe('Active in the last hour');
    expect(lastActiveWording(other(ago(59)), now)).toBe('Active in the last hour');
  });

  it('counts whole hours under a day', () => {
    expect(lastActiveWording(other(ago(60)), now)).toBe('1 hour ago');
    expect(lastActiveWording(other(ago(3 * 60 + 40)), now)).toBe('3 hours ago');
    expect(lastActiveWording(other(ago(23 * 60 + 59)), now)).toBe('23 hours ago');
  });

  it('counts whole days from a day on', () => {
    expect(lastActiveWording(other(ago(24 * 60)), now)).toBe('1 day ago');
    expect(lastActiveWording(other(ago(4 * 24 * 60 + 300)), now)).toBe('4 days ago');
  });

  it('says "Active in the last hour" for a time just ahead of the viewer clock', () => {
    expect(lastActiveWording(other('2026-10-12T14:05:00.000Z'), now)).toBe(
      'Active in the last hour',
    );
  });
});
