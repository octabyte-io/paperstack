'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { FloatingViewer } from '@paperstack/ui/components/floating-viewer';
import { Pill } from '@paperstack/ui/components/pill';
import { Download, Info } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { typeIcons } from '@/components/documents/document-type-icons';
import {
  type PageCount,
  PreviewBody,
  PreviewFailed,
  PreviewLoading,
  VersionNotFound,
} from '@/components/documents/preview-body';
import type { OlderVersion } from '@/components/documents/use-document-viewer';
import { useOlderVersion } from '@/components/documents/use-older-version';
import { fileDownload } from '@/document-download';
import { formatSize, typeName } from '@/document-format';
import type { Document } from '@/document-list';
import { reaches } from '@/levels';
import { olderVersionTag, type Version } from '@/version-history';
import { shortVersionName } from '@/version-restore';

/** The viewer's props: the document it is open on, how it closes, and its top bar's extras. */
interface ViewerProps {
  document: Document;
  open: boolean;
  onClose: () => void;
  actions?: ReactNode;
  /**
   * Whether the role allows downloading (`documents.download`); the Download buttons show only
   * when the document's `level` allows it too.
   */
  canDownload: boolean;
  /** The Info button's details panel, floating over the viewer while `open`. */
  info?:
    | {
        open: boolean;
        onToggle: () => void;
        panel: ReactNode;
      }
    | undefined;
}

/**
 * The top bar's Download (icon only on phones) of the file shown: "Download", or "Download
 * version N" for an older `version`.
 */
function DownloadAction({ document, version }: { document: Document; version?: Version }) {
  const { href, label } = fileDownload(document, version);
  const text = version ? label : 'Download';
  return (
    <a
      href={href}
      download
      aria-label={label}
      title={text}
      className={buttonVariants({ size: 'md', className: 'max-sm:size-10 max-sm:px-0' })}
    >
      <Download aria-hidden />
      <span className="max-sm:hidden">{text}</span>
    </a>
  );
}

/** A PDF's "Page N of M" in the top bar, once its pages are drawn. */
function PageCounter({ count }: { count: PageCount | undefined }) {
  if (!count) return null;
  return (
    <span className="rounded-full bg-hover px-2.5 py-1 text-xs whitespace-nowrap text-ink-2 tabular-nums">
      {`Page ${String(count.page)} of ${String(count.pages)}`}
    </span>
  );
}

/** An older version's tag: "Version N · <date> · Older version", or "vN · Older" on phones. */
function OlderVersionTag({ version }: { version: Version }) {
  return (
    <>
      <span className="max-sm:hidden">
        <Pill tone="warning">{olderVersionTag(version)}</Pill>
      </span>
      <span className="sm:hidden">
        <Pill tone="warning">{`${shortVersionName(version.number)} · Older`}</Pill>
      </span>
    </>
  );
}

/**
 * The floating viewer on the current version of `document` (while `open`), or on its `older`
 * version: its title, file name and size in the top bar with a PDF's "Page N of M", `actions`
 * (more top-bar buttons), Download (with `canDownload` and Download in its folder) and close, and its file drawn on the solid inside. An older
 * version is tagged "Version N · <date> · Older version" with "Download version N", or shows
 * "Version not found" when the document has no such version. Esc, the close button or a click on
 * the dimmed list calls `onClose`. With `info`, an Info button in the top bar toggles its `panel`
 * (the details panel, on the viewer layer) floating over the viewer from the right; Esc then closes
 * only the panel. Switching to another document or version keeps the same window (and its panel).
 */
export function DocumentViewer({
  document,
  older,
  open,
  onClose,
  actions,
  canDownload,
  info,
}: Omit<ViewerProps, 'document'> & {
  document: Document | undefined;
  older?: OlderVersion | undefined;
}) {
  const [pageCount, setPageCount] = useState<PageCount>();
  const [attempt, setAttempt] = useState(0);
  const lookup = useOlderVersion(older, attempt);
  if (!document) return null;
  const version = lookup?.state === 'found' ? lookup.version : undefined;
  // The file shown, once known: the current version, or the older one found.
  const file = lookup === undefined ? document : version;
  const { icon: Icon, color } = typeIcons[typeName(document.mimeType)];
  const downloads = canDownload && reaches(document.level, 'download');
  return (
    <FloatingViewer
      open={open}
      onClose={onClose}
      label={`Preview of ${document.title}`}
      icon={<Icon aria-hidden className={`size-5 shrink-0 ${color}`} strokeWidth={1.75} />}
      title={document.title}
      subtitle={file && `${file.fileName} · ${formatSize(file.sizeBytes)}`}
      closeLabel="Close preview"
      closeTitle="Close (Esc)"
      panel={info?.panel}
      panelOpen={info?.open ?? false}
      actions={
        <>
          {version && <OlderVersionTag version={version} />}
          <PageCounter count={pageCount} />
          {actions}
          {file && downloads && <DownloadAction document={document} version={version} />}
          {info && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Info"
              title="Info"
              aria-pressed={info.open}
              onClick={info.onToggle}
              className={info.open ? 'bg-hover text-ink' : undefined}
            >
              <Info strokeWidth={1.75} />
            </Button>
          )}
        </>
      }
    >
      {lookup === undefined && (
        // A new version (uploaded or restored from Info) draws afresh.
        <PreviewBody
          key={`${document.id}:${String(document.versionNumber)}`}
          document={document}
          canDownload={downloads}
          onPage={setPageCount}
        />
      )}
      {lookup?.state === 'loading' && <PreviewLoading />}
      {lookup?.state === 'missing' && older && <VersionNotFound number={older.number} />}
      {lookup?.state === 'failed' && (
        <PreviewFailed
          onRetry={() => {
            setAttempt(attempt + 1);
          }}
        />
      )}
      {version && (
        <PreviewBody
          key={`${document.id}/${String(version.number)}`}
          document={document}
          version={version}
          canDownload={downloads}
          onPage={setPageCount}
        />
      )}
    </FloatingViewer>
  );
}
