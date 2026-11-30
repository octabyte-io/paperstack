'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Pill, PillLink } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { canPreview } from '@paperstack/preview-rule';
import { Check, Copy, Download, Eye, LoaderCircle, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Page } from '@/all-pages';
import type { VersionRestore } from '@/components/documents/use-version-restore';
import { NamedUser } from '@/components/named-user';
import { ShowMore } from '@/components/show-more';
import { useCopied } from '@/components/use-copied';
import { versionDownloadAddress } from '@/document-download';
import { formatSize } from '@/document-format';
import type { Document } from '@/document-list';
import { formatMoment } from '@/time-format';
import { byMonth, loadVersions, shortChecksum, type Version } from '@/version-history';
import { shortVersionName } from '@/version-restore';

/** Opens a version in the viewer: an older `version`, or `undefined` for the current one. */
type VersionPreview = (older: Version | undefined) => void;

/**
 * The history as loaded so far; or, when its first page couldn't be loaded, why (the flood limit's
 * wait) or `undefined`.
 */
interface Loaded {
  /** The document id and current version number the history was loaded for. */
  key: string;
  page: Page<Version> | string | undefined;
}

/** A version's short checksum, and a button copying the full one. */
function Checksum({ sha256 }: { sha256: string }) {
  const { copied, copy } = useCopied();
  const Icon = copied ? Check : Copy;
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      <code title={`SHA-256 ${sha256}`} className="font-mono text-xs text-ink-2">
        {shortChecksum(sha256)}
      </code>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label={copied ? 'Checksum copied' : 'Copy checksum'}
        title={copied ? 'Checksum copied' : 'Copy the full checksum'}
        onClick={() => {
          copy(sha256);
        }}
      >
        <Icon className={copied ? 'text-success' : undefined} strokeWidth={1.75} />
      </Button>
    </span>
  );
}

/** An older version's Restore button: spinning with "Restoring…" while it runs. */
function RestoreButton({
  number,
  running,
  onClick,
}: {
  number: number;
  /** The version being restored, if any; every Restore is greyed out meanwhile. */
  running: number | undefined;
  onClick: () => void;
}) {
  const runsHere = running === number;
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={running !== undefined}
      aria-label={`${runsHere ? 'Restoring' : 'Restore'} version ${String(number)}`}
      onClick={onClick}
    >
      {runsHere ? (
        <LoaderCircle aria-hidden className="animate-spin" />
      ) : (
        <RotateCcw aria-hidden strokeWidth={1.75} />
      )}
      {runsHere ? 'Restoring…' : 'Restore'}
    </Button>
  );
}

/** How long a version jumped to from a "Restored from" chip stays highlighted. */
const highlightMs = 2500;

/**
 * One entry of the timeline: "Version N" (marked Current when it is, and "Restored from vN" when
 * restored, a link jumping to that version), Restore for an older version when given `restore`,
 * its Preview when given `onPreview` and its own type can be previewed, its Download link for
 * someone who may download, its Change note when it has one, who saved it
 * and when, and its size with the short checksum. A `fresh` entry (just restored) glows once; a
 * `highlighted` one is ringed.
 */
function Entry({
  documentId,
  version,
  current,
  canDownload,
  restore,
  onPreview,
  fresh,
  highlighted,
  onJump,
  now,
}: {
  documentId: string;
  version: Version;
  current: boolean;
  canDownload: boolean;
  /** The version being restored, and how to restore this one; none when it can't be restored. */
  restore: { running: number | undefined; start: () => void } | undefined;
  /** Opens this version in the viewer; none when it can't be previewed here. */
  onPreview: VersionPreview | undefined;
  fresh: boolean;
  highlighted: boolean;
  onJump: (number: number) => void;
  now: Date | undefined;
}) {
  const saved = now && formatMoment(version.createdAt, now);
  const name = `Version ${String(version.number)}`;
  const { restoredFrom } = version;
  return (
    <li
      id={`version-${String(version.number)}`}
      data-version={version.number}
      data-highlighted={highlighted || undefined}
      className={`relative mb-1 rounded-ctl pt-0.5 pr-1 pb-3 pl-7 transition-shadow ${fresh ? 'motion-safe:animate-fresh' : ''} ${highlighted ? 'bg-selected ring-2 ring-accent' : ''}`}
    >
      <span
        aria-hidden
        className={`absolute top-1.5 left-0 size-4 rounded-full border-2 ${current ? 'border-accent bg-accent' : 'border-line bg-surface'}`}
      />
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-semibold">{name}</span>
        {current && <Pill tone="accent">Current</Pill>}
        {restoredFrom !== null && (
          <PillLink
            href={`#version-${String(restoredFrom)}`}
            onClick={(event) => {
              event.preventDefault();
              onJump(restoredFrom);
            }}
          >
            Restored from {shortVersionName(restoredFrom)}
          </PillLink>
        )}
        <span className="ml-auto flex items-center gap-1">
          {restore && (
            <RestoreButton
              number={version.number}
              running={restore.running}
              onClick={restore.start}
            />
          )}
          {onPreview && canPreview(version.mimeType) && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Preview ${name.toLowerCase()}`}
              title="Preview"
              onClick={() => {
                onPreview(current ? undefined : version);
              }}
            >
              <Eye strokeWidth={1.75} />
            </Button>
          )}
          {canDownload && (
            <a
              href={versionDownloadAddress(documentId, version.number)}
              download
              aria-label={`Download version ${String(version.number)}`}
              title={`Download ${version.fileName}`}
              className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            >
              <Download strokeWidth={1.75} />
            </a>
          )}
        </span>
      </div>
      {version.changeNote && (
        <p data-change-note className="text-sm break-words text-ink">
          {version.changeNote}
        </p>
      )}
      <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-ink-3">
        <NamedUser user={version.createdBy} compact />
        <span aria-hidden>·</span>
        <time dateTime={version.createdAt} title={saved?.full} className="shrink-0">
          {saved?.label}
        </time>
      </p>
      <div className="mt-1.5 flex items-center gap-2 rounded-ctl bg-surface-2 px-2 py-1 text-xs text-ink-2">
        <span className="min-w-0 flex-1 truncate" title={version.fileName}>
          {formatSize(version.sizeBytes)}
        </span>
        <Checksum sha256={version.sha256} />
      </div>
    </li>
  );
}

/**
 * The details panel's Versions tab: `document`'s history as a timeline, newest first and grouped by
 * month, with its current version (the newest) marked; 50 versions at a time, with Load more after
 * them. Each version's Download shows only for someone who may download (`canDownload`), and each
 * older version's Restore only when given `restore` (someone who may edit). Given `onPreview`,
 * each version whose own type can be previewed has Preview, which calls it with that version when
 * older, or `undefined` for the current one. A "Restored from vN"
 * chip scrolls to vN and highlights it for a moment.
 */
export function VersionHistory({
  document,
  canDownload,
  restore,
  onPreview,
}: {
  document: Document;
  canDownload: boolean;
  restore?: VersionRestore | undefined;
  onPreview?: VersionPreview | undefined;
}) {
  const now = useNow();
  const timeline = useRef<HTMLElement>(null);
  // A new object on every jump, so jumping to the same version again re-runs the effect below.
  const [highlighted, setHighlighted] = useState<{ number: number }>();
  const key = `${document.id}/${String(document.versionNumber)}`;
  const [loaded, setLoaded] = useState<Loaded>();
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  // Whether the last "Load more" failed: `true`, or why (the flood limit's wait).
  const [moreFailed, setMoreFailed] = useState<boolean | string>(false);

  useEffect(() => {
    let current = true;
    void loadVersions(document.id).then((page) => {
      if (current) setLoaded({ key, page });
    });
    return () => {
      current = false;
    };
  }, [document.id, key, attempt]);

  // Scrolls to the version jumped to, once it shows, and rings it for a moment.
  useEffect(() => {
    if (!highlighted) return;
    const target = timeline.current?.querySelector(
      `[data-version="${String(highlighted.number)}"]`,
    );
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    const timer = setTimeout(() => {
      setHighlighted(undefined);
    }, highlightMs);
    return () => {
      clearTimeout(timer);
    };
  }, [highlighted]);

  const shown = loaded?.key === key ? loaded : undefined;
  if (!shown) {
    return (
      <p className="mt-6 flex justify-center text-ink-3">
        <LoaderCircle aria-label="Loading the history" className="size-5 animate-spin" />
      </p>
    );
  }
  const { page } = shown;
  if (typeof page !== 'object') {
    return (
      <div className="mt-6 flex flex-col items-center gap-2">
        <p role="alert" className="text-sm text-danger">
          The history could not be loaded.{page === undefined ? '' : ` ${page}`}
        </p>
        <Button
          onClick={() => {
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  // The newest version the history holds is the current one, even when someone added it since.
  const newest = page.items[0]?.number ?? document.versionNumber;

  /** Adds the versions of `pages` (loaded after the ones shown) to the history. */
  const append = (pages: Page<Version>[]) => {
    setLoaded((before) =>
      before?.key === key && typeof before.page === 'object'
        ? {
            key,
            page: pages.reduce<Page<Version>>(
              (all, next) => ({
                items: [...all.items, ...next.items],
                nextCursor: next.nextCursor,
              }),
              before.page,
            ),
          }
        : before,
    );
  };

  /**
   * Loads the pages after the ones shown and adds them: just the next one, or, given `wanted`,
   * until one holds that version (or none are left).
   */
  const loadUntil = async (wanted?: number) => {
    const pages: Page<Version>[] = [];
    let cursor = page.nextCursor;
    setLoadingMore(true);
    setMoreFailed(false);
    while (cursor !== null) {
      const next = await loadVersions(document.id, cursor);
      if (typeof next !== 'object') {
        setMoreFailed(next ?? true);
        break;
      }
      pages.push(next);
      cursor = next.nextCursor;
      if (wanted === undefined || next.items.some(({ number }) => number === wanted)) break;
    }
    setLoadingMore(false);
    append(pages);
  };

  const loadMore = () => {
    void loadUntil();
  };

  /** Shows version `number` (loading more first while it is further down), then jumps to it. */
  const jump = (number: number) => {
    const shownAlready = page.items.some((version) => version.number === number);
    void (shownAlready ? Promise.resolve() : loadUntil(number)).then(() => {
      setHighlighted({ number });
    });
  };

  return (
    <section ref={timeline} aria-label="Version history" className="relative mt-4">
      <span aria-hidden className="absolute top-8 bottom-4 left-[7px] w-0.5 bg-line" />
      {byMonth(page.items).map(({ month, versions }) => (
        <div key={month} role="group" aria-label={month}>
          <h3 className="relative mb-2 -ml-1 w-max rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-ink-2 ring-1 ring-line">
            {month}
          </h3>
          <ul>
            {versions.map((version) => (
              <Entry
                key={version.number}
                documentId={document.id}
                version={version}
                current={version.number === newest}
                canDownload={canDownload}
                restore={
                  restore && version.number !== newest
                    ? {
                        running: restore.running,
                        start: () => {
                          restore.restore(version.number, newest);
                        },
                      }
                    : undefined
                }
                onPreview={onPreview}
                fresh={version.number === restore?.fresh && version.number === newest}
                highlighted={version.number === highlighted?.number}
                onJump={jump}
                now={now}
              />
            ))}
          </ul>
        </div>
      ))}
      {page.nextCursor !== null && (
        <ShowMore
          label="Load more"
          loading={loadingMore}
          failed={moreFailed !== false}
          failedText={
            typeof moreFailed === 'string'
              ? moreFailed
              : 'More versions could not be loaded. Try again.'
          }
          onClick={loadMore}
        />
      )}
    </section>
  );
}
