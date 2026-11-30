import { formatSize } from './document-format';
import type { components } from './lib/api/schema.gen';
import { formatNumber } from './number-format';
import { formatDate, type ViewerPlace } from './time-format';

/** One of the person's exports, as the api answers it. */
export type Export = components['schemas']['Export'];

/** What an export would hold if started now, as `POST /api/v1/exports/preview` answers it. */
export type ExportPreview = components['schemas']['ExportPreview'];

/** Which versions an export takes: every one, or only each document's current one. */
export type ExportVersions = Export['versions'];

/** Whether `exported` is still waiting or being built, so it may be cancelled and is followed. */
export function isLive(exported: Export): boolean {
  return exported.state === 'waiting' || exported.state === 'running';
}

const headings: Record<Export['state'], string> = {
  waiting: 'Exporting',
  running: 'Exporting',
  ready: 'Export ready',
  failed: 'Export failed',
  cancelled: 'Export cancelled',
  expired: 'Export expired',
};

/** The tray's header: "Exporting · Clients", "Export ready · Clients", … */
export function trayHeading(exported: Export): string {
  return `${headings[exported.state]} · ${exported.scopeName}`;
}

/**
 * Where `exported` stands, in one line: "Waiting to start", "Building… 1,240 of 5,000 documents",
 * "Ready · 164 MB · kept until 11 Nov 2026", "Failed: storage is full", "Cancelled" or "Expired on
 * 2 Nov 2026", its days written for the viewer (`place`).
 */
export function exportStatus(exported: Export, place: ViewerPlace = {}): string {
  const count = (value: number) => formatNumber(value, { locale: place.locale });
  switch (exported.state) {
    case 'waiting':
      return 'Waiting to start';
    case 'running':
      return `Building… ${count(exported.documentsDone)} of ${count(exported.documentCount)} documents`;
    case 'ready':
      return [
        'Ready',
        formatSize(exported.sizeBytes ?? 0),
        `kept until ${formatDate(exported.keepUntil ?? exported.createdAt, place)}`,
      ].join(' · ');
    case 'failed':
      return `Failed: ${exported.problem ?? 'something went wrong'}`;
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return `Expired on ${formatDate(exported.keepUntil ?? exported.createdAt, place)}`;
  }
}

/** How far a building export got, from 0 to 1, for its bar; none unless it is being built. */
export function exportProgress(exported: Export): number | undefined {
  if (exported.state !== 'running') return undefined;
  if (exported.documentCount === 0) return 1;
  return Math.min(1, exported.documentsDone / exported.documentCount);
}

/** "850 MB written" under a building export; nothing otherwise. */
export function writtenLine(exported: Export): string | undefined {
  return exported.state === 'running' ? `${formatSize(exported.bytesWritten)} written` : undefined;
}

/** Which buttons `exported` offers, in the tray and on the Exports page. */
export function exportButtons(exported: Export): {
  /** Cancel, at once, while it waits or is built. */
  cancel: boolean;
  /** Download and Delete, once ready. */
  download: boolean;
  remove: boolean;
  /** ×, closing the tray, once it is no longer live. */
  close: boolean;
} {
  const live = isLive(exported);
  const ready = exported.state === 'ready';
  return { cancel: live, download: ready, remove: ready, close: !live };
}

/** Where the browser downloads a ready export's ZIP, through web's `/api` forwarder. */
export function exportDownloadAddress(exported: Export): string {
  return `/api/v1/exports/${encodeURIComponent(exported.id)}/download`;
}

/** The short toast once a download starts, naming the ZIP as it is saved. */
export function downloadToast(exported: Export): string {
  return `Downloading “${exported.fileName ?? `PaperStack export - ${exported.scopeName}.zip`}”`;
}

/**
 * What an Export dialog is asked for: a folder (with its name, to show), the selected documents,
 * or the whole organization.
 */
export type ExportScope =
  | { scope: 'folder'; folderId: string; name: string }
  | { scope: 'selection'; documentIds: readonly string[] }
  | { scope: 'organization' };

/** What `POST /api/v1/exports/preview` takes, and a start takes with the version choice. */
export type ExportCover = components['schemas']['PreviewExportInput'];

/** `scope` as the api's preview and start take it, without the name shown for a folder. */
export function exportCover(scope: ExportScope): ExportCover {
  switch (scope.scope) {
    case 'folder':
      return { scope: 'folder', folderId: scope.folderId };
    case 'selection':
      return { scope: 'selection', documentIds: [...scope.documentIds] };
    case 'organization':
      return { scope: 'organization' };
  }
}

/**
 * The Export dialog's title and subject line: "Export" with the folder's name or "3 selected
 * documents", or "Export whole organization" alone.
 */
export function exportHeading(scope: ExportScope): { title: string; subject?: string } {
  switch (scope.scope) {
    case 'folder':
      return { title: 'Export', subject: scope.name };
    case 'selection': {
      const count = scope.documentIds.length;
      return {
        title: 'Export',
        subject: `${formatNumber(count)} selected ${count === 1 ? 'document' : 'documents'}`,
      };
    }
    case 'organization':
      return { title: 'Export whole organization', subject: undefined };
  }
}

/**
 * "238 documents go in", with ", with the folders inside" for a folder, its count apart so it can
 * stand out.
 */
export function goInLine(
  preview: ExportPreview,
  scope: ExportScope,
): { count: string; words: string } {
  const one = preview.documentCount === 1;
  const inside = scope.scope === 'folder' ? ', with the folders inside' : '';
  return {
    count: formatNumber(preview.documentCount),
    words: `${one ? 'document goes' : 'documents go'} in${inside}`,
  };
}

/**
 * "12 left out: you may only view them. The archive lists them in " (then `left out.csv`), its
 * count apart for the warning colour; nothing when none are left out.
 */
export function leftOutLine(preview: ExportPreview): { count: string; why: string } | undefined {
  if (preview.leftOutCount === 0) return undefined;
  const them = preview.leftOutCount === 1 ? 'it' : 'them';
  return {
    count: `${formatNumber(preview.leftOutCount)} left out`,
    why: `: you may only view ${them}. The archive lists ${them} in `,
  };
}

/** A version choice's rough size, "about 164 MB", never exact; nothing when nothing goes in. */
export function roughSize(preview: ExportPreview, versions: ExportVersions): string | undefined {
  if (preview.documentCount === 0) return undefined;
  return `about ${formatSize(preview.roughSizeBytes[versions])}`;
}

/**
 * Why Start is off, in the api's own words: one export already waiting or being built, 5 ready
 * kept, or nothing to export because every document is View-only. Nothing when it may start.
 */
export function startOffLine(preview: ExportPreview): string | undefined {
  return preview.refusal?.detail;
}

const keepWorking = 'You can keep working.';
const emailWhenReady = "We'll email you when it's ready.";

/** The dialog's footer note; the email sentence only when email is set up. */
export function exportNote(preview: ExportPreview): string {
  return [
    'One ZIP, kept 7 days. Only you can download it.',
    keepWorking,
    ...(preview.emailsWhenDone ? [emailWhenReady] : []),
  ].join(' ');
}

/** The tray's note under a live export; the email sentence only when it is known to follow. */
export function liveNote(emails: boolean): string {
  return emails ? `${keepWorking} ${emailWhenReady}` : keepWorking;
}
