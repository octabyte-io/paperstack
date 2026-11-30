'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { showToast } from '@paperstack/ui/components/toast';
import { Download, Trash2 } from 'lucide-react';
import { downloadToast, type Export, exportDownloadAddress } from '@/export-view';

/**
 * A ready export's buttons: Download (the browser saves the ZIP, a toast names it) and Delete now
 * (`onRemove`), the same in the tray and on the Exports page.
 */
export function ExportReadyButtons({
  exported,
  onRemove,
}: {
  exported: Export;
  onRemove: () => void;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <a
        href={exportDownloadAddress(exported)}
        download
        aria-label={`Download the export of ${exported.scopeName}`}
        className={buttonVariants({ variant: 'primary', size: 'sm' })}
        onClick={() => {
          showToast(downloadToast(exported));
        }}
      >
        <Download />
        Download
      </a>
      <Button
        size="icon"
        variant="ghost"
        aria-label={`Delete the export of ${exported.scopeName}`}
        title="Delete now"
        onClick={onRemove}
      >
        <Trash2 strokeWidth={1.75} />
      </Button>
    </span>
  );
}
