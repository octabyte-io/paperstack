'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { isRetryable, type RetryableQueue } from '@/failed-queue-items';
import { coreQueueWords, pluginJobsHref } from '@/queue-words';
import type { CoreQueueRow, PluginQueueRow } from '@/system-queues';

/** A count in the table: grey at zero, a red badge for failures above zero, a dash for none. */
function Count({ count, failures = false }: { count: number | null; failures?: boolean }) {
  if (count === null) return <span className="text-ink-3">–</span>;
  if (failures && count > 0) {
    return (
      <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-danger/12 px-2 text-xs font-semibold text-danger">
        {count}
      </span>
    );
  }
  return <span className={count === 0 ? 'text-ink-3' : undefined}>{count}</span>;
}

const cell = 'px-3 py-3 text-right tabular-nums';

/**
 * One of PaperStack's own queues: its counts, or that the queue server can't be reached. A row
 * whose failed items can be seen opens them as a whole (its name is the button), ending in a
 * chevron; one that can't be reached never opens.
 */
function CoreRow({ row, onOpen }: { row: CoreQueueRow; onOpen: (queue: RetryableQueue) => void }) {
  const { name, help } = coreQueueWords[row.queue];
  const { queue } = row;
  const opens = row.reachable && isRetryable(queue);
  const open = () => {
    if (isRetryable(queue)) onOpen(queue);
  };
  return (
    <tr
      data-queue={row.queue}
      className={`border-t border-line ${opens ? 'cursor-pointer hover:bg-hover' : ''}`}
      onClick={opens ? open : undefined}
    >
      <td className="px-3 py-3">
        {opens ? (
          <button
            type="button"
            className="text-left font-medium hover:text-accent"
            aria-label={`See failed ${name}`}
            onClick={(event) => {
              event.stopPropagation();
              open();
            }}
          >
            {name}
          </button>
        ) : (
          <div className="font-medium">{name}</div>
        )}
        <div className="text-xs text-ink-3">{help}</div>
      </td>
      {row.reachable ? (
        <>
          <td className={cell}>
            <Count count={row.waiting} />
          </td>
          <td className={cell}>
            <Count count={row.running} />
          </td>
          <td className={cell}>
            <Count count={row.failed} failures />
          </td>
          <td className="pr-3 text-ink-3">
            {opens && <ChevronRight className="size-4" aria-hidden />}
          </td>
        </>
      ) : (
        <td colSpan={4} className="px-3 py-3 text-right text-ink-3">
          Can’t reach the queue server
        </td>
      )}
    </tr>
  );
}

/** One installed plugin with plugin jobs: its runs' counts, linking to its Jobs section. */
function PluginRow({ row }: { row: PluginQueueRow }) {
  const href = pluginJobsHref(row.name);
  return (
    <tr data-plugin={row.name} className="border-t border-line hover:bg-hover">
      <td className="px-3 py-3">
        <a href={href} className="font-medium hover:text-accent">
          {row.displayName}
        </a>{' '}
        {row.standing === 'off' && <Pill>Off</Pill>}
        {row.standing === 'held_off' && <Pill tone="warning">Held off</Pill>}
      </td>
      <td className={cell}>
        <Count count={row.waiting} />
      </td>
      <td className={cell}>
        <Count count={row.running} />
      </td>
      <td className={cell} title="Runs that ended with failures">
        <Count count={row.endedWithFailures} failures />
      </td>
      <td className="pr-3">
        <a
          href={href}
          aria-label={`${row.displayName} jobs`}
          className="text-ink-3 hover:text-accent"
        >
          <ExternalLink className="size-4" aria-hidden />
        </a>
      </td>
    </tr>
  );
}

/**
 * Settings → System's Background work table: PaperStack's own queues with their waiting, running
 * and failed counts, then, under "Plugin jobs", each installed plugin with plugin jobs. A core row
 * opened hands its queue to `onOpen`.
 */
export function BackgroundWork({
  queues,
  plugins,
  onOpen,
}: {
  queues: CoreQueueRow[];
  plugins: PluginQueueRow[];
  onOpen: (queue: RetryableQueue) => void;
}) {
  return (
    // `relative` keeps the hidden "Open" heading (placed absolutely) inside the scroll box, so a
    // phone never scrolls the whole page sideways.
    <div className="relative overflow-x-auto rounded-panel border border-line bg-surface">
      <table aria-label="Background work" className="w-full min-w-[34rem] text-sm">
        <thead className="bg-surface-2 text-xs text-ink-3">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Queue</th>
            <th className="px-3 py-2 text-right font-medium">Waiting</th>
            <th className="px-3 py-2 text-right font-medium">Running</th>
            <th className="px-3 py-2 text-right font-medium">Failed</th>
            <th className="w-10">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {queues.map((row) => (
            <CoreRow key={row.queue} row={row} onOpen={onOpen} />
          ))}
          <tr className="border-t border-line bg-surface-2">
            <th colSpan={5} className="px-3 py-1.5 text-left text-xs font-medium text-ink-3">
              Plugin jobs · counted from each plugin’s runs, retried from its Jobs section
            </th>
          </tr>
          {plugins.length === 0 && (
            <tr className="border-t border-line">
              <td colSpan={5} className="px-3 py-3 text-ink-3">
                No installed plugin has jobs.
              </td>
            </tr>
          )}
          {plugins.map((row) => (
            <PluginRow key={row.name} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
