'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { rememberTimeZone, timeZoneOf } from '@/time-zone';

/**
 * Keeps the viewer's time zone in its cookie, so the next server-rendered load can send it. With
 * `refresh` (the server judged a date-and-time condition without the zone, in UTC, on a first
 * visit), loads the page again from the server once the cookie is set, so the days are the
 * viewer's own. Shows nothing.
 */
export function TimeZoneCookie({ refresh = false }: { refresh?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    rememberTimeZone(document);
    if (refresh && timeZoneOf(document.cookie) !== undefined) router.refresh();
  }, [refresh, router]);
  return null;
}
