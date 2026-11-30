'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CirclePause,
  FileText,
  LoaderCircle,
  RotateCw,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import {
  DuplicateRow,
  ExistedRow,
  FoldedDuplicates,
  SkippedRow,
} from '@/components/uploads/duplicate-rows';
import { ReviewDuplicates } from '@/components/uploads/review-duplicates';
import { useAskFirst } from '@/components/use-ask-first';
import { usePhone } from '@/components/use-phone';
import { useSheetHeight } from '@/components/use-sheet-height';
import { stopQuestion } from '@/upload-leaving';
import type { LineFile, UploadLine } from '@/upload-line';
import {
  inPanelOrder,
  isPanelOpen,
  overallProgress,
  panelActions,
  panelSummary,
  pausedText,
  type ReviewAnswer,
  statusText,
} from '@/upload-panel-view';

/** What the panel's buttons do; the upload line decides what each one means. */
interface PanelHandlers {
  skip: (id: string) => void;
  uploadAnyway: (id: string) => void;
  uploadAfterAll: (id: string) => void;
  trashNewCopy: (id: string) => void;
  skipAllDuplicates: () => void;
  uploadAllAnyway: () => void;
  answerReview: (answer: ReviewAnswer) => void;
  retry: (id: string) => void;
  cancel: (id: string) => void;
  retryAllFailed: () => void;
  clearFinished: () => void;
  cancelAll: () => void;
}

/**
 * One file in the panel: its name and a bar while sending, else where it is; failed ones in red,
 * with Retry when trying again could help; a Duplicate in amber with Skip / Upload anyway (or,
 * saved all the same, Move the new copy to the trash); a skipped one, or a new copy moved to the
 * trash, struck through. × cancels a file being checked, sending or waiting, and removes a
 * failed one.
 */
function PanelRow({ file, handlers }: { file: LineFile; handlers: PanelHandlers }) {
  if (file.state === 'duplicate') {
    return (
      <DuplicateRow
        file={file}
        onSkip={() => {
          handlers.skip(file.id);
        }}
        onUploadAnyway={() => {
          handlers.uploadAnyway(file.id);
        }}
      />
    );
  }
  if (file.state === 'skipped' || file.state === 'trashed') {
    return (
      <SkippedRow
        file={file}
        onUploadAfterAll={() => {
          handlers.uploadAfterAll(file.id);
        }}
      />
    );
  }
  if (file.state === 'done' && file.alreadyExisted) {
    return (
      <ExistedRow
        file={file}
        alreadyExisted={file.alreadyExisted}
        onTrashNewCopy={() => {
          handlers.trashNewCopy(file.id);
        }}
      />
    );
  }
  const failed = file.state === 'failed';
  return (
    <li
      data-upload={file.state}
      className={`flex items-center gap-3 px-4 py-2.5 ${failed ? 'bg-danger/8' : ''}`}
    >
      {failed ? (
        <CircleAlert aria-hidden className="size-5 shrink-0 text-danger" strokeWidth={1.75} />
      ) : (
        <FileText aria-hidden className="size-5 shrink-0 text-ink-3" strokeWidth={1.75} />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium" title={file.file.name}>
          {file.file.name}
        </div>
        {file.state === 'sending' ? (
          <div className="mt-1 flex items-center gap-2">
            <div className="flex-1">
              <ProgressBar value={file.sent} label={`Uploading ${file.file.name}`} />
            </div>
            <span className="text-xs whitespace-nowrap text-ink-2 tabular-nums">
              {statusText(file)}
            </span>
          </div>
        ) : failed ? (
          <p role="alert" className="text-xs text-danger">
            {statusText(file)}
          </p>
        ) : (
          <div className="text-xs text-ink-3">{statusText(file)}</div>
        )}
      </div>
      {file.state === 'done' ? (
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success" strokeWidth={1.75} />
      ) : (
        <div className="flex shrink-0 items-center gap-1">
          {file.state === 'failed' && file.canRetry && (
            <Button
              size="sm"
              aria-label={`Retry ${file.file.name}`}
              onClick={() => {
                handlers.retry(file.id);
              }}
            >
              <RotateCw />
              Retry
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${failed ? 'Remove' : 'Cancel'} ${file.file.name}`}
            onClick={() => {
              handlers.cancel(file.id);
            }}
          >
            <X />
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * The upload panel floating in the bottom-right corner, or on phones a bottom sheet that starts
 * folded to its summary line: the batch's summary, its overall bar while files run, every file
 * (Duplicates first, then failed, sending, waiting and finished) with its buttons, and a footer
 * with Review, Skip all N duplicates / Upload all anyway, Retry all failed, Clear finished and
 * Cancel all; folded, it keeps the Duplicates' header with Review and Skip all. Review opens a
 * floating panel from the right that walks the Duplicates one at a time. Fold/unfold (tapping the summary does the same),
 * and × to close it, which first asks while files are unfinished. Glass, because it is a
 * floating frame panel. Nothing shows while the line is empty. On the other signed-in pages
 * (`away`) it leads back to Documents. While the line is paused for too many uploads, a line under
 * the bar says so and counts down until it carries on.
 */
export function UploadPanel({
  line,
  handlers,
  away,
  onClose,
}: {
  line: UploadLine;
  handlers: PanelHandlers;
  away: boolean;
  onClose: () => void;
}) {
  const sheet = useRef<HTMLElement>(null);
  const phone = usePhone();
  // `undefined` until the person folds or unfolds it: open on desktop, folded on phones.
  const [chosen, setChosen] = useState<boolean>();
  // Whether the Review panel was opened; it shows only while a Duplicate waits for an answer.
  const [reviewing, setReviewing] = useState(false);
  const askFirst = useAskFirst();
  const shown = line.files.length > 0 || line.note !== undefined;
  useSheetHeight(sheet, shown, '--upload-sheet-height');
  if (!shown) return null;
  const open = isPanelOpen(chosen, phone);
  const { title, detail, state } = panelSummary(line);
  const progress = overallProgress(line);
  const paused = pausedText(line);
  const actions = panelActions(line);
  const answerAll = actions.answerAllDuplicates;
  const review = () => {
    setReviewing(true);
  };
  if (reviewing && !actions.review) setReviewing(false);
  const close = () => {
    askFirst.ask(stopQuestion(line), onClose);
  };
  const toggle = () => {
    setChosen(!open);
  };
  return (
    <section
      ref={sheet}
      aria-label="Uploads"
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[70dvh] flex-col overflow-hidden rounded-t-panel border glass-strong pb-[env(safe-area-inset-bottom)] text-ink shadow-2xl md:inset-x-auto md:right-4 md:bottom-4 md:w-96 md:rounded-panel md:pb-0"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        {state === 'running' ? (
          <LoaderCircle aria-hidden className="size-5 shrink-0 animate-spin text-accent" />
        ) : state === 'failed' ? (
          <CircleAlert aria-hidden className="size-5 shrink-0 text-danger" strokeWidth={1.75} />
        ) : (
          <CircleCheck aria-hidden className="size-5 shrink-0 text-success" strokeWidth={1.75} />
        )}
        <button type="button" className="min-w-0 flex-1 text-left" onClick={toggle}>
          <div className="truncate text-sm font-semibold" data-upload-summary>
            {title}
          </div>
          {detail && (
            <div className="truncate text-xs text-ink-2" data-upload-detail>
              {detail}
            </div>
          )}
        </button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={open ? 'Fold the upload list' : 'Show the upload list'}
          aria-expanded={open}
          onClick={toggle}
        >
          {open ? <ChevronDown /> : <ChevronUp />}
        </Button>
        <Button variant="ghost" size="icon" aria-label="Close uploads" onClick={close}>
          <X />
        </Button>
      </div>
      {progress !== undefined && (
        <div className="px-4 pb-3">
          <ProgressBar value={progress} label="All uploads" />
        </div>
      )}
      {paused !== undefined && (
        <p
          role="status"
          data-upload-paused
          className="flex items-center gap-2 border-t border-line bg-warning/8 px-4 py-2.5 text-sm text-ink tabular-nums"
        >
          <CirclePause aria-hidden className="size-5 shrink-0 text-warning" strokeWidth={1.75} />
          {paused}
        </p>
      )}
      {line.note !== undefined && (
        <p
          role="alert"
          className="border-t border-line bg-danger/8 px-4 py-2.5 text-sm text-danger"
        >
          {line.note}
        </p>
      )}
      {!open && (
        <FoldedDuplicates line={line} onSkipAll={handlers.skipAllDuplicates} onReview={review} />
      )}
      {open && line.files.length > 0 && (
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-t border-line">
          {inPanelOrder(line).map((file) => (
            <PanelRow key={file.id} file={file} handlers={handlers} />
          ))}
        </ul>
      )}
      {open &&
        (actions.retryAllFailed ||
          actions.clearFinished ||
          actions.cancelAll ||
          actions.review) && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-2.5">
            {actions.review && (
              <Button size="sm" variant="ghost" onClick={review}>
                Review
              </Button>
            )}
            {answerAll && (
              <>
                <Button size="sm" variant="primary" onClick={handlers.skipAllDuplicates}>
                  {answerAll}
                </Button>
                <Button size="sm" onClick={handlers.uploadAllAnyway}>
                  Upload all anyway
                </Button>
              </>
            )}
            {actions.retryAllFailed && (
              <Button size="sm" onClick={handlers.retryAllFailed}>
                <RotateCw />
                Retry all failed
              </Button>
            )}
            {actions.clearFinished && (
              <Button variant="ghost" size="sm" onClick={handlers.clearFinished}>
                Clear finished
              </Button>
            )}
            {actions.cancelAll && (
              <Button variant="ghost" size="sm" onClick={handlers.cancelAll}>
                Cancel all
              </Button>
            )}
          </div>
        )}
      <ReviewDuplicates
        line={line}
        open={reviewing && actions.review}
        onAnswer={handlers.answerReview}
        onClose={() => {
          setReviewing(false);
        }}
      />
      <ConfirmDialog
        {...askFirst.dialog}
        confirmLabel="Stop uploads"
        cancelLabel="Keep going"
        danger
      />
      {away && (
        <div className="flex justify-end border-t border-line px-4 py-2">
          <Link href="/" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Go to Documents
          </Link>
        </div>
      )}
    </section>
  );
}
