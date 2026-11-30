'use client';

import { Button } from '@paperstack/ui/components/button';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import { useNow } from '@paperstack/ui/lib/use-now';
import { Archive, Building2, Folder, ListChecks, Terminal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { EmptyNote } from '@/components/empty-note';
import {
  cancelExport,
  deleteExport,
  followEveryMs,
  readExport,
} from '@/components/exports/export-actions';
import { ExportReadyButtons } from '@/components/exports/export-ready-buttons';
import { ExportStateIcon } from '@/components/exports/export-state-icon';
import { exportMarks, isFaded, startedLine, withExport, withoutExport } from '@/export-list';
import { type Export, isLive, exportButtons, exportProgress, exportStatus } from '@/export-view';

const scopeIcons = { folder: Folder, selection: ListChecks, organization: Building2 };

/** When the export started, in the viewer's clock, with the full moment on hover. */
function Started({ exported }: { exported: Export }) {
  const now = useNow();
  const started = now && startedLine(exported, now);
  return (
    <time dateTime={exported.createdAt} title={started?.full}>
      {started?.label}
    </time>
  );
}

/**
 * One export: its state icon, what was exported (a folder, selection or organization icon, then
 * the name), the status line (with a bar while it is built), when it started and its marks, then
 * Cancel while live or Download and Delete once ready. Expired and cancelled ones are faded with
 * no buttons. On phones the buttons go under the status.
 */
function ExportRow({
  exported,
  onCancel,
  onRemove,
}: {
  exported: Export;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const ScopeIcon = scopeIcons[exported.scope];
  const progress = exportProgress(exported);
  const buttons = exportButtons(exported);
  return (
    <li
      data-export={exported.id}
      className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-5 ${isFaded(exported) ? 'opacity-60' : ''}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="pt-0.5">
          <ExportStateIcon state={exported.state} />
        </span>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <ScopeIcon aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
            <span className="truncate font-medium" title={exported.scopeName}>
              {exported.scopeName}
            </span>
          </div>
          <p className={`text-sm ${exported.state === 'failed' ? 'text-danger' : 'text-ink-2'}`}>
            {exportStatus(exported)}
          </p>
          {progress !== undefined && (
            <div className="max-w-60 py-1">
              <ProgressBar value={progress} label={`Exporting ${exported.scopeName}`} />
            </div>
          )}
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-3">
            <Started exported={exported} />
            <span aria-hidden>·</span>
            <span>{exportMarks(exported).join(' · ')}</span>
            {exported.origin === 'command_line' && (
              <>
                <span aria-hidden>·</span>
                <span className="inline-flex items-center gap-1">
                  <Terminal aria-hidden className="size-3" />
                  <span>From the command line</span>
                </span>
              </>
            )}
          </p>
        </div>
      </div>
      {buttons.cancel && (
        <Button
          size="sm"
          className="self-start sm:self-center"
          aria-label={`Cancel the export of ${exported.scopeName}`}
          onClick={onCancel}
        >
          <X />
          Cancel
        </Button>
      )}
      {buttons.download && <ExportReadyButtons exported={exported} onRemove={onRemove} />}
    </li>
  );
}

/**
 * The live exports in `shown`, read again every few seconds: each takes its new state in place,
 * and one gone meanwhile (deleted in another tab) leaves the list.
 */
function useFollowLive(
  shown: readonly Export[],
  setShown: (change: (now: Export[]) => Export[]) => void,
) {
  const liveIds = shown
    .filter(isLive)
    .map((each) => each.id)
    .join(' ');
  useEffect(() => {
    if (liveIds === '') return;
    const timer = setInterval(() => {
      for (const id of liveIds.split(' '))
        void readExport(id).then((answer) => {
          if (answer.kind === 'read') setShown((now) => withExport(now, answer.exported));
          else if (answer.kind === 'gone') setShown((now) => withoutExport(now, id));
        });
    }, followEveryMs);
    return () => {
      clearInterval(timer);
    };
  }, [liveIds, setShown]);
}

/**
 * The Exports page's content: the person's own exports, newest first (`exports`, read whole by
 * the page), each a row with its state, what was exported, its status and marks, Cancel while live
 * and Download and Delete once ready, both acting at once; live ones are followed until they end.
 * With none, a calm note says where Export lives.
 */
export function ExportList({ exports }: { exports: Export[] }) {
  const [shown, setShown] = useState(exports);
  useFollowLive(shown, setShown);

  const cancel = (exported: Export) => {
    void cancelExport(exported, (answer) => {
      setShown((now) => withExport(now, answer));
    });
  };

  const remove = (exported: Export) => {
    void deleteExport(exported, () => {
      setShown((now) => withoutExport(now, exported.id));
    });
  };

  return (
    <>
      <PageHeader
        title="Exports"
        description="Each export is kept 7 days after it is ready. Only you can download yours."
      />
      {shown.length === 0 ? (
        <div className="border-t border-line">
          <EmptyNote icon={Archive} title="No exports yet">
            Export a folder from its ⋯ menu, or select documents and choose Export. Owners and
            Admins can export the whole organization from Settings › Organization.
          </EmptyNote>
        </div>
      ) : (
        <ul aria-label="Your exports" className="divide-y divide-line border-t border-line text-sm">
          {shown.map((exported) => (
            <ExportRow
              key={exported.id}
              exported={exported}
              onCancel={() => {
                cancel(exported);
              }}
              onRemove={() => {
                remove(exported);
              }}
            />
          ))}
        </ul>
      )}
    </>
  );
}
