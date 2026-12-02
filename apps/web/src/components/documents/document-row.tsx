'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { Download, Ellipsis, Eye } from 'lucide-react';
import Link from 'next/link';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { PageTile, type RowSelect } from '@/components/documents/page-tile';
import type { OpenRowMenu } from '@/components/documents/row-menu';
import { RowValuePills } from '@/components/documents/row-value-pills';
import { LimitedTag } from '@/components/folders/limited-mark';
import { NamedUser } from '@/components/named-user';
import { TagLine } from '@/components/tags/tag-line';
import { downloadAddress, downloadLabel } from '@/document-download';
import { documentPageAddress } from '@/document-link';
import { formatSize, typeName } from '@/document-format';
import { formatMoment } from '@/time-format';
import type { Document } from '@/document-list';

/** The columns of the documents table from `md` up; phones show two lines per row instead. */
export const documentColumns = 'md:grid-cols-[minmax(0,1fr)_110px_90px_170px_150px_104px]';

/**
 * When the document was uploaded, worded in the viewer's own clock, locale and time zone; styled as
 * the documents table's column unless `className` says otherwise.
 */
export function UploadedAt({
  createdAt,
  className = 'text-right text-label whitespace-nowrap text-ink-2 md:text-left md:text-sm',
}: {
  createdAt: string;
  className?: string;
}) {
  const now = useNow();
  const uploaded = now && formatMoment(createdAt, now);
  return (
    <time dateTime={createdAt} title={uploaded?.full} className={className}>
      {uploaded?.label}
    </time>
  );
}

/** The "v2" pill of a document with more than one version; nothing for its first. */
export function VersionPill({ versionNumber }: { versionNumber: number }) {
  return versionNumber >= 2 ? (
    <Pill title={`Version ${String(versionNumber)}`}>{`v${String(versionNumber)}`}</Pill>
  ) : null;
}

/**
 * The row's download icon: a plain browser download link, so the browser shows progress and
 * failures and the file never enters page memory. Faint on desktop until the row is hovered or
 * focused; always shown on phones with a 40px tap area. Its click never reaches the row.
 */
export function DownloadLink({ document }: { document: Document }) {
  return (
    <a
      href={downloadAddress(document.id)}
      download
      aria-label={downloadLabel(document.title)}
      title="Download"
      onClick={(event) => {
        event.stopPropagation();
      }}
      className={rowAction}
    >
      <Download aria-hidden className="size-4" />
    </a>
  );
}

/**
 * A document's title on its row or result block (`children`, the title as drawn): a link to its
 * document page. A click on it opens the page and never reaches the row, so it neither opens the
 * details panel nor selects the row; Ctrl/Cmd-click and middle-click open the page in a new tab.
 * It never prefetches: the page asks the api for the document, its folders and the limits, which
 * a list of titles in view would otherwise do for every document on show.
 */
export function DocumentTitleLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link
      href={documentPageAddress(id)}
      prefetch={false}
      onClick={(event) => {
        event.stopPropagation();
      }}
      className="rounded-sm outline-none hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {children}
    </Link>
  );
}

/** The look of a row's icon actions: faint on desktop until the row is hovered or focused. */
const rowAction =
  'grid size-10 place-items-center rounded-ctl text-ink-2 outline-none hover:bg-hover hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/50 md:size-8 md:opacity-40 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100';

/** The row's eye icon: opens the document's file in the viewer. Its click never reaches the row. */
export function PreviewButton({
  document,
  onPreview,
}: {
  document: Document;
  onPreview: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Preview ${document.title}`}
      title="Preview"
      onClick={(event) => {
        event.stopPropagation();
        onPreview();
      }}
      className={rowAction}
    >
      <Eye aria-hidden className="size-4" />
    </button>
  );
}

/** The row's ⋯ icon: opens its row menu beside it. Its click never reaches the row. */
function RowMenuButton({ document, onMenu }: { document: Document; onMenu: OpenRowMenu }) {
  return (
    <button
      type="button"
      aria-label={`More for ${document.title}`}
      aria-haspopup="menu"
      title="More"
      onClick={(event) => {
        event.stopPropagation();
        onMenu(document, event.currentTarget);
      }}
      className={rowAction}
    >
      <Ellipsis aria-hidden className="size-4" />
    </button>
  );
}

/**
 * The handlers that open a row's row menu (`onMenu`): a right-click anywhere on it (its tag pills
 * too) in place of the browser's menu, which a Shift+right-click still gives, or the Menu key or
 * Shift+F10 while it has the focus.
 */
function rowMenuOpenedBy(document: Document, onMenu: OpenRowMenu) {
  return {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (event.shiftKey) return;
      event.preventDefault();
      // A menu asked for from the keyboard comes with no spot: it opens beside the row.
      const keyboard = event.clientX === 0 && event.clientY === 0;
      onMenu(document, keyboard ? event.currentTarget : { x: event.clientX, y: event.clientY });
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const asked = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
      if (!asked || event.target !== event.currentTarget) return;
      event.preventDefault();
      onMenu(document, event.currentTarget);
    },
  };
}

/**
 * The handlers that open a document from its row (or result block, tabbable): a click or Enter on
 * it calls `onOpen`; a double-click (away from its buttons and links) calls `onPreview` without
 * selecting a word.
 */
export function openedBy(
  document: Document,
  onOpen: (document: Document) => void,
  onPreview?: (document: Document) => void,
) {
  return {
    onClick: () => {
      onOpen(document);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(document);
    },
    onMouseDown: (event: MouseEvent) => {
      // A double-click opens the preview; it shouldn't select a word of the row too.
      if (event.detail > 1) event.preventDefault();
    },
    onDoubleClick: (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('a, button, input, label')) return;
      onPreview?.(document);
    },
  };
}

/**
 * One document in the list: title with its page tile (and a "vN" pill once it has two or more
 * versions, and the "Limited" tag when it is limited) and its tags on one line under it, type, size,
 * uploader, upload time, an eye icon (with `onPreview`) and a download icon (with `canDownload`).
 * The title links to the document page. Clicking the row elsewhere, or Enter on it (rows are tabbable),
 * calls `onOpen`; double-clicking it (away from its buttons and links) also calls `onPreview`; it never downloads; clicking one of its tags calls `onFilterBy` instead. With a `select`, a box on the page tile's corner selects the row,
 * and a selected row is highlighted. A `fresh` row (just uploaded) glows briefly; the `open` row (shown in the details
 * panel) stays highlighted. An `unmatched` row (a selected row a tag change took out of the filter)
 * is dimmed and marked "no longer matches"; a row a plugin list action started here still works on
 * shows its `running` pill ("Re-tag…"). With `onMenu`, the row has a row menu: its ⋯ icon after
 * the others, a right-click on it, or the Menu key or Shift+F10 on it opens it.
 */
export function DocumentRow({
  document,
  onOpen,
  fresh = false,
  open = false,
  select,
  onFilterBy,
  onPreview,
  canDownload = true,
  unmatched = false,
  onMenu,
  running,
}: {
  document: Document;
  onOpen: (document: Document) => void;
  /** Opens the document in the viewer, from the row's eye icon. */
  onPreview?: ((document: Document) => void) | undefined;
  /** Whether the row offers its download icon: the role and the document's level allow it. */
  canDownload?: boolean;
  /** Called with a tag chip clicked on the row's tags line, to filter the list by it. */
  onFilterBy?: ((tag: Document['tags'][number]) => void) | undefined;
  fresh?: boolean;
  open?: boolean;
  /** The row's select box, for someone who may edit; none for a Viewer. */
  select?: RowSelect | undefined;
  /** Whether the row no longer has every tag the list is filtered by. */
  unmatched?: boolean;
  /** Opens the row's row menu. */
  onMenu?: OpenRowMenu | undefined;
  /** The label of a plugin list action this page started that still works on it ("Re-tag"). */
  running?: string | undefined;
}) {
  const type = typeName(document.mimeType);
  const size = formatSize(document.sizeBytes);
  const opened = openedBy(document, onOpen, onPreview);
  const menu = onMenu && rowMenuOpenedBy(document, onMenu);
  return (
    <div
      role="row"
      tabIndex={0}
      data-document={document.id}
      {...opened}
      onContextMenu={menu?.onContextMenu}
      onKeyDown={(event) => {
        opened.onKeyDown(event);
        menu?.onKeyDown(event);
      }}
      className={`group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-line px-4 py-3 outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset sm:px-5 ${documentColumns} ${open || select?.selected ? 'bg-selected' : 'hover:bg-hover'} ${fresh ? 'animate-fresh' : ''}`}
    >
      <div
        role="cell"
        className={`flex min-w-0 items-center gap-3 ${unmatched ? 'opacity-60' : ''}`}
      >
        <PageTile document={document} select={select} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <div className="truncate font-medium" title={document.title}>
              <DocumentTitleLink id={document.id}>{document.title}</DocumentTitleLink>
            </div>
            <VersionPill versionNumber={document.versionNumber} />
            {document.limited && <LimitedTag />}
            {running !== undefined && <Pill tone="accent">{`${running}…`}</Pill>}
            {unmatched && (
              <span className="shrink-0 rounded-full border border-line px-1.5 text-xs text-ink-2">
                no longer matches
              </span>
            )}
          </div>
          <div className="truncate text-xs text-ink-3 md:hidden">
            {type} · {size} · {document.createdBy.name}
          </div>
          <TagLine tags={document.tags} className="mt-1" onFilterBy={onFilterBy} />
          <RowValuePills document={document} />
        </div>
      </div>
      <div role="cell" className="hidden text-ink-2 md:block">
        {type}
      </div>
      <div role="cell" className="hidden text-right text-ink-2 tabular-nums md:block">
        {size}
      </div>
      <div role="cell" className="hidden min-w-0 text-ink-2 md:flex">
        <NamedUser user={document.createdBy} compact />
      </div>
      <div role="cell" className="text-right md:text-left">
        <UploadedAt createdAt={document.createdAt} />
      </div>
      <div role="cell" className="flex justify-end gap-1">
        {onPreview && (
          <PreviewButton
            document={document}
            onPreview={() => {
              onPreview(document);
            }}
          />
        )}
        {canDownload && <DownloadLink document={document} />}
        {onMenu && <RowMenuButton document={document} onMenu={onMenu} />}
      </div>
    </div>
  );
}
