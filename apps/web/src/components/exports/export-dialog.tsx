'use client';

import { Button } from '@paperstack/ui/components/button';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { Archive, CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { previewOutcome, startOutcome } from '@/export-outcome';
import {
  type Export,
  type ExportPreview,
  type ExportScope,
  type ExportVersions,
  exportCover,
  exportHeading,
  exportNote,
  goInLine,
  leftOutLine,
  roughSize,
  startOffLine,
} from '@/export-view';

const versionChoices: { value: ExportVersions; label: string; hint: string }[] = [
  { value: 'all', label: 'All versions', hint: 'Older versions sit beside each file.' },
  { value: 'current', label: 'Current version only', hint: 'Smaller and quicker.' },
];

/** The bordered "what goes in" box: the count, what is left out and why, and the trash rule. */
function WhatGoesIn({ preview, scope }: { preview: ExportPreview; scope: ExportScope }) {
  const goIn = goInLine(preview, scope);
  const leftOut = leftOutLine(preview);
  return (
    <div className="space-y-1 rounded-ctl border border-line p-3 text-sm" data-export-goes-in>
      <p>
        <span className="font-semibold tabular-nums">{goIn.count}</span> {goIn.words}
      </p>
      {leftOut && (
        <p className="text-ink-2">
          <span className="font-medium text-warning tabular-nums">{leftOut.count}</span>
          {leftOut.why}
          <span className="font-mono">left out.csv</span>.
        </p>
      )}
      <p className="text-xs text-ink-3">Documents in the trash are never exported.</p>
    </div>
  );
}

/** "All versions" (the default) or "Current version only", each with its rough size. */
function VersionChoice({
  preview,
  versions,
  onChoose,
}: {
  preview: ExportPreview;
  versions: ExportVersions;
  onChoose: (versions: ExportVersions) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-sm font-medium">Versions</legend>
      {versionChoices.map((choice) => {
        const size = roughSize(preview, choice.value);
        const chosen = versions === choice.value;
        return (
          <label
            key={choice.value}
            className={`flex cursor-pointer items-start gap-3 rounded-ctl border px-3 py-2 text-sm ${chosen ? 'border-accent bg-accent/8' : 'border-line hover:bg-hover'}`}
          >
            <input
              type="radio"
              name="export-versions"
              checked={chosen}
              onChange={() => {
                onChoose(choice.value);
              }}
              className="mt-0.5 accent-accent"
            />
            <span className="min-w-0 flex-1">
              <span className="font-medium">{choice.label}</span>
              <span className="block text-xs text-ink-2">{choice.hint}</span>
            </span>
            {size && (
              <span className="text-xs whitespace-nowrap text-ink-3 tabular-nums">{size}</span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
}

/** A warning line: why Start is off, or why the export couldn't be counted or started. */
function Warning({ children }: { children: string }) {
  return (
    <p role="alert" className="flex gap-2 rounded-ctl bg-warning/10 px-3 py-2 text-sm text-warning">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
      {children}
    </p>
  );
}

/**
 * The Export dialog for `scope` (a folder, the selected documents or the whole organization),
 * named in its title and subject line: what goes in and what is left out (from the api's preview), the
 * version choice with rough sizes, the footer note, Cancel and Start export. Start is off, with a
 * warning line, while the api would refuse it; a refusal at start (a second tab) is said the same
 * way. Once started it hands the export to `onStarted` (with whether an email will follow).
 * Glass frame, solid contents; a bottom sheet on phones.
 */
export function ExportDialog({
  scope,
  onClose,
  onStarted,
}: {
  scope: ExportScope;
  onClose: () => void;
  onStarted: (exported: Export, emails: boolean) => void;
}) {
  const [preview, setPreview] = useState<ExportPreview>();
  const [problem, setProblem] = useState<string>();
  const [versions, setVersions] = useState<ExportVersions>('all');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void runApiAction(
      (api) => api.POST('/api/v1/exports/preview', { body: exportCover(scope) }),
      previewOutcome,
    ).then((outcome) => {
      if (!current) return;
      if (outcome.kind === 'previewed') setPreview(outcome.preview);
      else setProblem(outcome.message);
    });
    return () => {
      current = false;
    };
  }, [scope]);

  const start = () => {
    setBusy(true);
    void runApiAction(
      (api) => api.POST('/api/v1/exports', { body: { ...exportCover(scope), versions } }),
      startOutcome,
    ).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'started') onStarted(outcome.exported, preview?.emailsWhenDone ?? false);
      else setProblem(outcome.message);
    });
  };

  const startOff = problem ?? (preview && startOffLine(preview));
  const { title, subject } = exportHeading(scope);
  return (
    <SheetDialog
      open
      title={title}
      description={subject}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!preview || startOff !== undefined || busy}
            onClick={start}
          >
            <Archive />
            Start export
          </Button>
        </>
      }
    >
      <div className="mx-4 space-y-3 rounded-panel bg-surface p-3">
        {preview ? (
          <>
            <WhatGoesIn preview={preview} scope={scope} />
            <VersionChoice preview={preview} versions={versions} onChoose={setVersions} />
          </>
        ) : (
          !problem && (
            <p role="status" className="p-3 text-sm text-ink-2">
              Counting what goes in…
            </p>
          )
        )}
        {startOff && <Warning>{startOff}</Warning>}
        {preview && <p className="text-xs text-ink-3">{exportNote(preview)}</p>}
      </div>
    </SheetDialog>
  );
}
