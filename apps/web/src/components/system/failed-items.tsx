'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { Pill } from '@paperstack/ui/components/pill';
import { showToast } from '@paperstack/ui/components/toast';
import { useNow } from '@paperstack/ui/lib/use-now';
import { LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ShowMore } from '@/components/show-more';
import { panelAddress } from '@/document-link';
import {
  failedCountLine,
  type FailedQueueItem,
  type FailedQueueItemPage,
  itemFacts,
  itemHeading,
  keptLine,
  loadFailedItems,
  pluginOffToast,
  type RetryableQueue,
  retriedAllToast,
  retryAllFailed,
  retryAllHelp,
  retryAllQuestion,
  retryFailedItem,
  retryingToast,
} from '@/failed-queue-items';
import { formatNumber } from '@/number-format';
import { coreQueueWords } from '@/queue-words';
import { formatAgo } from '@/time-format';

/**
 * One failed item: its document (or what its event is about), its version or its handler and
 * event, tries and when, the raw reason, and Retry.
 */
function FailedItemRow({
  item,
  retryOff,
  onRetry,
}: {
  item: FailedQueueItem;
  retryOff: boolean;
  onRetry: (item: FailedQueueItem) => Promise<void>;
}) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const heading = itemHeading(item);
  return (
    <li data-item={item.id} className="rounded-ctl border border-line bg-surface p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {item.documentId === null ? (
            <p className="font-medium break-words">{heading}</p>
          ) : (
            <a
              href={panelAddress('/', item.documentId)}
              className="font-medium break-words hover:text-accent"
            >
              {heading}
            </a>
          )}
          <p className="mt-0.5 text-xs text-ink-3">
            {itemFacts(item)} ·{' '}
            <time dateTime={item.failedAt}>{now && formatAgo(item.failedAt, now)}</time>
          </p>
        </div>
        <Button
          size="sm"
          disabled={retryOff || busy}
          focusableWhenDisabled
          aria-label={`Retry ${heading}`}
          onClick={() => {
            setBusy(true);
            void onRetry(item).finally(() => {
              setBusy(false);
            });
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}
          Retry
        </Button>
      </div>
      {item.gaveUp && (
        <div className="mt-2">
          <Pill tone="danger">Gave up for good</Pill>
        </div>
      )}
      <pre className="mt-2 max-h-32 overflow-auto rounded-ctl bg-surface-2 p-2 font-mono text-xs break-all whitespace-pre-wrap text-ink-2">
        {item.reason}
      </pre>
    </li>
  );
}

/** What the panel shows: the list loading, a page (and those after it), or why it can't. */
type Shown = 'loading' | 'failed' | FailedQueueItemPage;

/**
 * The failed items of one core queue, newest first: each with Retry, "Show more" while there are
 * more, and "Retry all failed" (asked first). While the queue server can't be reached, Retry and
 * Retry all are off and say why.
 */
function FailedItems({ queue }: { queue: RetryableQueue }) {
  const [shown, setShown] = useState<Shown>('loading');
  const [unreachable, setUnreachable] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);

  const reload = useCallback(async () => {
    const page = await loadFailedItems(queue);
    if (page === 'unreachable') setUnreachable(true);
    else if (page !== 'failed') setUnreachable(false);
    setShown(page === 'unreachable' ? 'failed' : page);
  }, [queue]);

  useEffect(() => {
    let open = true;
    void loadFailedItems(queue).then((page) => {
      if (!open) return;
      setUnreachable(page === 'unreachable');
      setShown(page === 'unreachable' ? 'failed' : page);
    });
    return () => {
      open = false;
    };
  }, [queue]);

  const retry = async (item: FailedQueueItem) => {
    const outcome = await retryFailedItem(queue, item.id);
    if (outcome === 'retried') {
      showToast(retryingToast(item));
      setShown((page) =>
        typeof page === 'object'
          ? {
              ...page,
              items: page.items.filter(({ id }) => id !== item.id),
              total: page.total - 1,
            }
          : page,
      );
    } else if (outcome === 'no-longer-failed') {
      showToast('No longer failed', { tone: 'error' });
      await reload();
    } else if (outcome === 'unreachable') {
      setUnreachable(true);
    } else if (typeof outcome === 'object') {
      showToast(pluginOffToast(outcome.pluginOff), { tone: 'error' });
    } else {
      showToast('Couldn’t retry it. Try again.', { tone: 'error' });
    }
  };

  const retryAll = async () => {
    setRetryingAll(true);
    const outcome = await retryAllFailed(queue);
    setRetryingAll(false);
    setAsking(false);
    if (outcome === 'unreachable') setUnreachable(true);
    else if (outcome === 'failed') showToast('Couldn’t retry them. Try again.', { tone: 'error' });
    else {
      showToast(retriedAllToast(outcome));
      await reload();
    }
  };

  const showMore = async (page: FailedQueueItemPage) => {
    if (page.nextCursor === null) return;
    setMoreLoading(true);
    setMoreFailed(false);
    const next = await loadFailedItems(queue, page.nextCursor);
    setMoreLoading(false);
    if (typeof next !== 'object') {
      setMoreFailed(true);
      if (next === 'unreachable') setUnreachable(true);
      return;
    }
    setShown((current) =>
      typeof current === 'object'
        ? {
            items: [...current.items, ...next.items],
            nextCursor: next.nextCursor,
            total: next.total,
          }
        : current,
    );
  };

  return (
    <div className="space-y-3 pt-3">
      {unreachable && (
        <p role="alert" className="text-sm text-danger">
          Can’t reach the queue server, so Retry is off.
        </p>
      )}
      {shown === 'loading' && <p className="text-sm text-ink-3">Loading…</p>}
      {shown === 'failed' && !unreachable && (
        <p role="alert" className="text-sm text-danger">
          The failed items could not be loaded.
        </p>
      )}
      {typeof shown === 'object' && shown.items.length === 0 && shown.nextCursor === null && (
        <p className="text-sm text-ink-3">Nothing failed.</p>
      )}
      {typeof shown === 'object' && (shown.items.length > 0 || shown.nextCursor !== null) && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-2">{failedCountLine(shown.total)}</p>
            <Button
              variant="primary"
              size="sm"
              disabled={unreachable}
              focusableWhenDisabled
              onClick={() => {
                setAsking(true);
              }}
            >
              Retry all failed
            </Button>
          </div>
          <ul className="space-y-2">
            {shown.items.map((item) => (
              <FailedItemRow key={item.id} item={item} retryOff={unreachable} onRetry={retry} />
            ))}
          </ul>
          {shown.nextCursor !== null && (
            <ShowMore
              loading={moreLoading}
              failed={moreFailed}
              failedText="More failed items could not be loaded."
              label={`Show more (${formatNumber(Math.max(shown.total - shown.items.length, 0))} more)`}
              onClick={() => {
                void showMore(shown);
              }}
            />
          )}
          <ConfirmDialog
            open={asking}
            question={retryAllQuestion(shown.total)}
            confirmLabel="Retry all"
            busy={retryingAll}
            onConfirm={() => {
              void retryAll();
            }}
            onCancel={() => {
              setAsking(false);
            }}
          >
            {retryAllHelp(queue)}
          </ConfirmDialog>
        </>
      )}
      <p className="text-xs text-ink-3">{keptLine(queue)}</p>
    </div>
  );
}

/**
 * The floating panel from the right with the failed items of `queue`, titled "Failed · <queue>";
 * closed while `queue` is undefined.
 */
export function FailedItemsPanel({
  queue,
  onClose,
}: {
  queue: RetryableQueue | undefined;
  onClose: () => void;
}) {
  const title = `Failed · ${queue ? coreQueueWords[queue].name : ''}`;
  return (
    <FloatingPanel
      open={queue !== undefined}
      onClose={onClose}
      label={title}
      title={title}
      closeLabel="Close failed items"
    >
      {queue && <FailedItems key={queue} queue={queue} />}
    </FloatingPanel>
  );
}
