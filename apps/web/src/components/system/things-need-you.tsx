'use client';

import { Button } from '@paperstack/ui/components/button';
import { TriangleAlert } from 'lucide-react';
import { isRetryable, type RetryableQueue } from '@/failed-queue-items';
import type { ThingThatNeedsYou } from '@/system-queues';

/**
 * What one line of the box offers: "See and retry" (opening the queue's failed items), "Open its
 * Jobs", or nothing.
 */
function ActionOf({
  thing,
  onOpen,
}: {
  thing: ThingThatNeedsYou;
  onOpen: (queue: RetryableQueue) => void;
}) {
  if (thing.kind === 'failed') {
    const { queue } = thing;
    if (!isRetryable(queue)) return null;
    return (
      <Button
        size="sm"
        onClick={() => {
          onOpen(queue);
        }}
      >
        See and retry
      </Button>
    );
  }
  if (thing.kind === 'plugin') {
    return (
      <a href={thing.href} className="text-sm text-accent hover:underline">
        Open its Jobs
      </a>
    );
  }
  return null;
}

/**
 * The red-tinted "One thing needs you" / "N things need you" box at the top of Settings → System,
 * one sentence per line with its own action; nothing at all when nothing is wrong. "See and retry"
 * hands its queue to `onOpen`.
 */
export function ThingsNeedYou({
  things,
  onOpen,
}: {
  things: ThingThatNeedsYou[];
  onOpen: (queue: RetryableQueue) => void;
}) {
  if (things.length === 0) return null;
  const heading =
    things.length === 1 ? 'One thing needs you' : `${String(things.length)} things need you`;
  return (
    <section
      aria-label={heading}
      className="mx-4 mb-4 rounded-panel border border-danger/30 bg-danger/5 p-4 sm:mx-5"
    >
      <h2 className="mb-2 flex items-center gap-2 font-medium">
        <TriangleAlert className="size-4 text-danger" strokeWidth={1.75} aria-hidden />
        {heading}
      </h2>
      <ul className="space-y-2">
        {things.map((thing) => (
          <li
            key={thing.text}
            className="flex flex-wrap items-center justify-between gap-2 rounded-ctl bg-surface px-3 py-2 text-sm"
          >
            <span>{thing.text}</span>
            <ActionOf thing={thing} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    </section>
  );
}
