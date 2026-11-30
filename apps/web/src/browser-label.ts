/** The browser and system names the api read from a browser's user agent (`null` when unreadable). */
export interface BrowserNames {
  browser: string | null;
  os: string | null;
}

/**
 * How a browser you're signed in on is named: "Firefox on Windows", only the one name known
 * ("Firefox" or "Windows"), or "Unknown browser" when neither is (such as a script).
 */
export function browserLabel({ browser, os }: BrowserNames): string {
  if (browser !== null && os !== null) return `${browser} on ${os}`;
  return browser ?? os ?? 'Unknown browser';
}
