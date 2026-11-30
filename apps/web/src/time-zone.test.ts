// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { TimeZoneCookie } from '@/components/time-zone-cookie';
import { rememberTimeZone, timeZoneOf, viewerTimeZone } from './time-zone';

/** How many times the page was asked to load again from the server. */
const router = vi.hoisted(() => ({ refreshed: 0 }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => (router.refreshed += 1) }),
}));

afterEach(() => {
  router.refreshed = 0;
  cleanup();
  document.cookie = 'paperstack_tz=; path=/; max-age=0';
});

describe("the viewer's time zone", () => {
  it("is the browser's own IANA zone", () => {
    expect(viewerTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('is kept in a small cookie the page sets itself, so the server-rendered load can send it', () => {
    render(createElement(TimeZoneCookie));

    expect(document.cookie).toContain(
      `paperstack_tz=${encodeURIComponent(viewerTimeZone() ?? '')}`,
    );
  });

  it('loads the list again once set, when the server judged a date-and-time condition without it', () => {
    render(createElement(TimeZoneCookie, { refresh: true }));

    expect(timeZoneOf(document.cookie)).toBe(viewerTimeZone());
    expect(router.refreshed).toBe(1);
  });

  it('leaves the list as it is when the server had the zone, or needed none', () => {
    render(createElement(TimeZoneCookie));

    expect(router.refreshed).toBe(0);
  });

  it("is set again when the browser's zone changed", () => {
    document.cookie = 'paperstack_tz=Asia%2FKarachi; path=/';

    rememberTimeZone(document, 'Europe/Berlin');

    expect(document.cookie).toBe('paperstack_tz=Europe%2FBerlin');
  });

  it('is read back from the cookie header on the server, a zone the api can take or none', () => {
    expect(timeZoneOf('paperstack_session=abc; paperstack_tz=Asia%2FKarachi')).toBe('Asia/Karachi');
    expect(timeZoneOf('paperstack_tz=Mars%2FOlympus')).toBeUndefined();
    expect(timeZoneOf('paperstack_tz=%E0%A4%A')).toBeUndefined();
    expect(timeZoneOf('paperstack_session=abc')).toBeUndefined();
    expect(timeZoneOf(null)).toBeUndefined();
  });
});
