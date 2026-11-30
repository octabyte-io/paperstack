const hour = 3_600_000;
const day = 24 * hour;

/**
 * When a browser you're signed in on was last active, in words counted from `now`: "Active now"
 * for this browser (it is in use as you read), "Active in the last hour", then "3 hours ago", then
 * "4 days ago" ("1 hour ago", "1 day ago" when one). The api writes the time at most hourly, so
 * nothing finer is said. Before the viewer's clock is known (`now` undefined, as on the server)
 * only this browser can be worded.
 */
export function lastActiveWording(
  { current, lastActiveAt }: { current: boolean; lastActiveAt: string },
  now: Date | undefined,
): string | undefined {
  if (current) return 'Active now';
  if (!now) return undefined;
  const elapsed = now.getTime() - new Date(lastActiveAt).getTime();
  if (elapsed < hour) return 'Active in the last hour';
  if (elapsed < day) return ago(Math.floor(elapsed / hour), 'hour');
  return ago(Math.floor(elapsed / day), 'day');
}

function ago(count: number, unit: 'hour' | 'day'): string {
  return `${String(count)} ${unit}${count === 1 ? '' : 's'} ago`;
}
