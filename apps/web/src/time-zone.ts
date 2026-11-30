// The viewer's time zone, sent to the api as `tz` with every documents list call (date-and-time
// conditions take a day in the viewer's own zone), and never put in the page address. The browser
// keeps it in a small cookie it sets itself, so the server-rendered first load can send it too.

/** The cookie holding the viewer's IANA time zone. */
const timeZoneCookie = 'paperstack_tz';

/** A year, in seconds: how long the cookie lasts before the browser sets it again. */
const yearSeconds = 365 * 24 * 60 * 60;

/** `zone` when it is a time zone the platform knows (an IANA name such as `Asia/Karachi`), else none. */
function knownTimeZone(zone: string): string | undefined {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    // Not a time zone.
    return undefined;
  }
}

/** The browser's own IANA time zone, or none when it doesn't say. */
export function viewerTimeZone(): string | undefined {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone === '' ? undefined : zone;
}

/** The time zone in a `Cookie` header, when it holds a zone the platform knows; else none. */
export function timeZoneOf(cookieHeader: string | null): string | undefined {
  const value = (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${timeZoneCookie}=`))
    ?.slice(timeZoneCookie.length + 1);
  if (value === undefined) return undefined;
  try {
    return knownTimeZone(decodeURIComponent(value));
  } catch {
    // A cookie value that isn't encoded text.
    return undefined;
  }
}

/** Keeps `zone` (the browser's own by default) in the time zone cookie, unless it is there already. */
export function rememberTimeZone(page: Document, zone = viewerTimeZone()): void {
  if (zone === undefined || timeZoneOf(page.cookie) === zone) return;
  page.cookie = `${timeZoneCookie}=${encodeURIComponent(zone)}; path=/; max-age=${String(yearSeconds)}; samesite=lax`;
}
