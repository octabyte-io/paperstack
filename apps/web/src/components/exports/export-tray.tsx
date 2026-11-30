'use client';

import { Button } from '@paperstack/ui/components/button';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ExportReadyButtons } from '@/components/exports/export-ready-buttons';
import { ExportStateIcon } from '@/components/exports/export-state-icon';
import { useSheetHeight } from '@/components/use-sheet-height';
import {
  type Export,
  isLive,
  liveNote,
  exportButtons,
  trayHeading,
  exportProgress,
  exportStatus,
  writtenLine,
} from '@/export-view';

/**
 * The export tray in the bottom-right corner, built like the upload panel (a bottom sheet on
 * phones, 24rem wide on desktop) and sitting just above it when both are open: the export's state
 * and name, a fold button (folded, just the status line) and, once it is no longer live, ×. Its
 * body says how far it got (Waiting to start; Building… with a bar and what it wrote; Ready with
 * its size and keep-until day; Failed with its short problem), with Cancel while live, Download
 * and Delete once ready, and the link to all the person's exports. Glass frame, solid body.
 */
export function ExportTray({
  exported,
  emails,
  onCancel,
  onRemove,
  onClose,
}: {
  exported: Export;
  /** Whether an email will follow once it is ready, so the tray may say so. */
  emails: boolean;
  onCancel: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<HTMLElement>(null);
  const [folded, setFolded] = useState(false);
  useSheetHeight(sheet, true, '--export-tray-height');
  const status = exportStatus(exported);
  const progress = exportProgress(exported);
  const written = writtenLine(exported);
  const buttons = exportButtons(exported);
  const failed = exported.state === 'failed';
  return (
    <section
      ref={sheet}
      aria-label="Export"
      className="fixed inset-x-0 bottom-[var(--upload-sheet-height,0px)] z-40 flex flex-col overflow-hidden rounded-t-panel border glass-strong text-ink shadow-2xl md:inset-x-auto md:right-4 md:bottom-[calc(var(--upload-sheet-height,-0.75rem)+1.75rem)] md:w-96 md:rounded-panel"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <ExportStateIcon state={exported.state} />
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => {
            setFolded(!folded);
          }}
        >
          <div className="truncate text-sm font-semibold" data-export-heading>
            {trayHeading(exported)}
          </div>
          {folded && (
            <div className="truncate text-xs text-ink-2" data-export-folded-status>
              {status}
            </div>
          )}
        </button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={folded ? 'Show the export' : 'Fold the export'}
          aria-expanded={!folded}
          onClick={() => {
            setFolded(!folded);
          }}
        >
          {folded ? <ChevronUp /> : <ChevronDown />}
        </Button>
        {buttons.close && (
          <Button variant="ghost" size="icon" aria-label="Close the export" onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
      {!folded && (
        <div className="space-y-2 border-t border-line bg-surface px-4 py-3 text-sm">
          {progress !== undefined && (
            <ProgressBar value={progress} label={`Exporting ${exported.scopeName}`} />
          )}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className={failed ? 'text-danger' : 'text-ink-2'} data-export-status>
                {status}
              </p>
              {written && <p className="text-xs text-ink-3 tabular-nums">{written}</p>}
              {isLive(exported) && <p className="text-xs text-ink-3">{liveNote(emails)}</p>}
              {failed && <p className="text-xs text-ink-3">Start a new export to try again.</p>}
            </div>
            {buttons.cancel && (
              <Button size="sm" onClick={onCancel}>
                <X />
                Cancel
              </Button>
            )}
            {buttons.download && <ExportReadyButtons exported={exported} onRemove={onRemove} />}
          </div>
          <Link href="/exports" className="block text-xs text-accent hover:underline">
            All your exports
          </Link>
        </div>
      )}
    </section>
  );
}
