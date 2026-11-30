import { Upload } from 'lucide-react';
import { documentColumns } from '@/components/documents/document-row';
import { dropSlotLimits } from '@/upload-line';
import type { UploadLimits } from '@/upload-limits';

/** The documents table's column headings, newest upload first. */
export function TableHead() {
  return (
    <div
      role="row"
      data-head
      className={`hidden gap-x-4 border-b border-line px-5 py-2 text-xs font-medium text-ink-2 md:grid ${documentColumns}`}
    >
      <span role="columnheader">Title</span>
      <span role="columnheader">Type</span>
      <span role="columnheader" className="text-right">
        Size
      </span>
      <span role="columnheader">Uploaded by</span>
      <span role="columnheader" aria-sort="descending" className="inline-flex items-center gap-1">
        Uploaded <span aria-hidden>↓</span>
      </span>
      <span role="columnheader">
        <span className="sr-only">Download</span>
      </span>
    </div>
  );
}

/**
 * The dashed slot at the top of the list while files are dragged over it, where new rows land in
 * `place` (the open folder, or Documents).
 */
export function DropSlot({ limits, place }: { limits: UploadLimits; place: string }) {
  return (
    <div role="row" data-drop-slot className="p-2">
      <div
        role="cell"
        className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-panel border-2 border-dashed border-accent bg-accent/10 px-4 py-6 text-center text-accent"
      >
        <Upload aria-hidden className="size-5" />
        <span className="font-medium">Drop files here to add them to {place}</span>
        <span className="text-ink-2">· {dropSlotLimits(limits)}</span>
      </div>
    </div>
  );
}
