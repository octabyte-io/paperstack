'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { type PreviewKind, previewKind } from '@paperstack/preview-rule';
import { AlertTriangle, Download, FileQuestion, RotateCw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { typeIcons } from '@/components/documents/document-type-icons';
import { usePreviewFile } from '@/components/documents/use-preview-file';
import { fileDownload } from '@/document-download';
import { formatSize, typeName } from '@/document-format';
import type { Document } from '@/document-list';
import type { Version } from '@/version-history';

/** The file the viewer shows: `document`'s current version, or its older `version`. */
interface PreviewedFile {
  document: Document;
  version?: Version | undefined;
  /** Whether the person may download it (role and level); no Download buttons otherwise. */
  canDownload: boolean;
}

/** Where a PDF's reader is: on `page` of its `pages`. */
export type PageCount = { page: number; pages: number };

// pdf.js draws on canvases in the browser only, so the drawer never renders on the server.
const PdfPages = dynamic(() => import('@/components/documents/pdf-pages'), {
  ssr: false,
  loading: PreviewLoading,
});

/** The big Download of a message: the file shown, as a plain browser download; none without `canDownload`. */
function DownloadButton({ document, version, canDownload }: PreviewedFile) {
  if (!canDownload) return null;
  const { href, label } = fileDownload(document, version);
  return (
    <a
      href={href}
      download
      aria-label={label}
      className={buttonVariants({ variant: 'primary', size: 'lg' })}
    >
      <Download aria-hidden />
      Download
    </a>
  );
}

/** A centred message in place of the file: an icon, a heading, a line, then its buttons. */
function Message({
  icon,
  heading,
  line,
  children,
}: {
  icon: ReactNode;
  heading: string;
  line: string;
  children?: ReactNode;
}) {
  return (
    <div className="grid h-full place-items-center overflow-auto p-6">
      <div className="flex max-w-sm flex-col items-center text-center">
        {icon}
        <p className="mt-4 text-base font-semibold">{heading}</p>
        <p className="mt-1 text-sm text-ink-2">{line}</p>
        {children !== undefined && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>
        )}
      </div>
    </div>
  );
}

/** "No preview yet": the file's big type icon and, for someone who may download it, its Download. */
function NoPreview({ document, version, canDownload }: PreviewedFile) {
  const type = typeName((version ?? document).mimeType);
  const { icon: Icon, color } = typeIcons[type];
  return (
    <Message
      icon={
        <span className="grid size-16 place-items-center rounded-2xl bg-hover">
          <Icon aria-hidden className={`size-9 ${color}`} strokeWidth={1.5} />
        </span>
      }
      heading="No preview yet"
      line={`${type === 'File' ? 'This file' : `A ${type}`} can’t be shown here yet.${canDownload ? ' Download it to open it on your computer.' : ''}`}
    >
      <DownloadButton document={document} version={version} canDownload={canDownload} />
    </Message>
  );
}

/** "Version not found": the document has no version `number` (as the address writes it). */
export function VersionNotFound({ number }: { number: string }) {
  return (
    <Message
      icon={
        <span className="grid size-14 place-items-center rounded-full bg-hover text-ink-3">
          <FileQuestion aria-hidden className="size-7" strokeWidth={1.75} />
        </span>
      }
      heading="Version not found"
      line={`This document has no version ${number}. Its Versions tab lists the ones it has.`}
    />
  );
}

/** Stands in for the file while it comes. */
export function PreviewLoading() {
  return (
    <p role="status" className="grid h-full place-items-center text-sm text-ink-3">
      Loading preview…
    </p>
  );
}

/**
 * The warning when the file couldn't be loaded, with Try again and (as `children`) its Download;
 * `why` says how long to wait when the api's flood limit refused it.
 */
export function PreviewFailed({
  onRetry,
  why,
  children,
}: {
  onRetry: () => void;
  why?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <Message
      icon={
        <span className="grid size-14 place-items-center rounded-full bg-danger/10 text-danger">
          <AlertTriangle aria-hidden className="size-7" strokeWidth={1.75} />
        </span>
      }
      heading="This preview couldn’t be loaded"
      line={
        why ??
        'Something went wrong while loading the file. Try again, or download it to open it on your computer.'
      }
    >
      <Button size="lg" onClick={onRetry}>
        <RotateCw aria-hidden />
        Try again
      </Button>
      {children}
    </Message>
  );
}

/** A picture fitted to the space; a click shows it at full size, scrolling, and another fits it again. */
function Picture({ address, title }: { address: string; title: string }) {
  const [fullSize, setFullSize] = useState(false);
  return (
    <div className="h-full overflow-auto">
      <button
        type="button"
        aria-label={fullSize ? 'Fit to the window' : 'Show full size'}
        onClick={() => {
          setFullSize(!fullSize);
        }}
        className={`outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset ${fullSize ? 'block min-w-max cursor-zoom-out' : 'grid size-full cursor-zoom-in place-items-center p-3 sm:p-6'}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- an object URL of fetched bytes, which next/image can't take */}
        <img
          src={address}
          alt={title}
          className={fullSize ? 'max-w-none' : 'max-h-full max-w-full object-contain shadow-lg'}
        />
      </button>
    </div>
  );
}

/**
 * Text on a solid sheet in monospace, long lines wrapped. When fewer bytes came than the file
 * holds, a note says how much is shown.
 */
function Text({ text, bytes, sizeBytes }: { text: string; bytes: number; sizeBytes: number }) {
  return (
    <div className="h-full overflow-auto p-3 sm:p-6">
      <div className="mx-auto max-w-[52rem] rounded-xl border border-line bg-surface shadow-sm">
        <pre className="px-4 py-4 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap sm:px-6">
          {text}
        </pre>
        {bytes < sizeBytes && (
          <p className="border-t border-line px-4 py-3 text-sm text-ink-2 sm:px-6">
            {`Showing the first ${formatSize(bytes)} of ${formatSize(sizeBytes)}. Download the file to read all of it.`}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Every page of the PDF in `data`, one under another on the solid inside, scrolling. Tells
 * `onPage` which page is in view as it scrolls (the last whose top has passed the upper third),
 * and `undefined` when it goes; `onFailed` when the PDF can't be drawn.
 */
function PdfView({
  data,
  onPage,
  onFailed,
}: {
  data: ArrayBuffer;
  onPage: (count: PageCount | undefined) => void;
  onFailed: () => void;
}) {
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (pages === 0) return;
    onPage({ page, pages });
    return () => {
      onPage(undefined);
    };
  }, [page, pages, onPage]);
  return (
    <div
      data-scroll
      className="relative h-full overflow-auto p-3 sm:p-6"
      onScroll={(event) => {
        const scroller = event.currentTarget;
        const line = scroller.scrollTop + scroller.clientHeight / 3;
        const passed = [...scroller.querySelectorAll<HTMLElement>('[data-page]')].filter(
          (box) => box.offsetTop <= line,
        ).length;
        setPage(Math.max(1, passed));
      }}
    >
      <PdfPages data={data} onLoaded={setPages} onFailed={onFailed} />
    </div>
  );
}

/** The fetched file drawn as `drawing`, or what stands in for it while loading or after a failure. */
function FetchedPreview({
  document,
  version,
  canDownload,
  drawing,
  onRetry,
  onPage,
}: PreviewedFile & {
  drawing: PreviewKind;
  onRetry: () => void;
  onPage: (count: PageCount | undefined) => void;
}) {
  const file = usePreviewFile(document.id, drawing, version?.number);
  const [drawFailed, setDrawFailed] = useState(false);
  const failDrawing = useCallback(() => {
    setDrawFailed(true);
  }, []);
  const failed = (
    <PreviewFailed onRetry={onRetry} why={file.state === 'failed' ? file.why : undefined}>
      <DownloadButton document={document} version={version} canDownload={canDownload} />
    </PreviewFailed>
  );
  if (drawFailed) return failed;
  switch (file.state) {
    case 'loading':
      return <PreviewLoading />;
    case 'image':
      return <Picture address={file.address} title={document.title} />;
    case 'text':
      return (
        <Text text={file.text} bytes={file.bytes} sizeBytes={(version ?? document).sizeBytes} />
      );
    case 'pdf':
      return <PdfView data={file.data} onPage={onPage} onFailed={failDrawing} />;
    case 'none':
      return <NoPreview document={document} version={version} canDownload={canDownload} />;
    case 'missing':
      return <VersionNotFound number={String(version?.number)} />;
    case 'failed':
      return failed;
  }
}

/**
 * The viewer's inside for the current version of `document` (or its older `version`), drawn the
 * way that version's own type is: a fitted picture, text, PDF pages (telling `onPage` which page is
 * in view), or "No preview yet" (without asking the api) for a type it can't draw. Its messages
 * offer the file's Download only with `canDownload`.
 */
export function PreviewBody({
  document,
  version,
  canDownload,
  onPage,
}: PreviewedFile & { onPage: (count: PageCount | undefined) => void }) {
  const [attempt, setAttempt] = useState(0);
  const drawing = previewKind((version ?? document).mimeType);
  if (drawing === undefined)
    return <NoPreview document={document} version={version} canDownload={canDownload} />;
  return (
    <FetchedPreview
      // Try again starts the fetch over.
      key={attempt}
      document={document}
      version={version}
      canDownload={canDownload}
      drawing={drawing}
      onPage={onPage}
      onRetry={() => {
        setAttempt(attempt + 1);
      }}
    />
  );
}
