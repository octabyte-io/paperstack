import type { Export } from './export-view';
import { formatNumber } from './number-format';
import { formatMoment, type ViewerPlace } from './time-format';

/**
 * When `exported` started, counted from `now` in the viewer's clock: "Started Today, 9:12",
 * "Started Yesterday, 16:21", "Started 4 Nov" (`label`), and the full moment for its tooltip.
 */
export function startedLine(
  exported: Export,
  now: Date,
  place: ViewerPlace = {},
): { label: string; full: string } {
  const { label, full } = formatMoment(exported.createdAt, now, place);
  return { label: `Started ${label === 'Just now' ? 'just now' : label}`, full };
}

/** A row's small marks: "All versions" or "Current version only", then "N left out" when any were. */
export function exportMarks(exported: Export, { locale }: ViewerPlace = {}): string[] {
  return [
    exported.versions === 'current' ? 'Current version only' : 'All versions',
    ...(exported.leftOutCount > 0
      ? [`${formatNumber(exported.leftOutCount, { locale })} left out`]
      : []),
  ];
}

/** Whether `exported` is over for good (expired or cancelled): faded, with no buttons. */
export function isFaded(exported: Export): boolean {
  return exported.state === 'expired' || exported.state === 'cancelled';
}

/** `shown` with `exported` (read again) in its own place; an export not shown is not added. */
export function withExport(shown: readonly Export[], exported: Export): Export[] {
  return shown.map((each) => (each.id === exported.id ? exported : each));
}

/** `shown` without the export `id` (deleted, or swept meanwhile). */
export function withoutExport(shown: readonly Export[], id: string): Export[] {
  return shown.filter((each) => each.id !== id);
}
