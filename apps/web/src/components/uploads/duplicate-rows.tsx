'use client';

import { Button } from '@paperstack/ui/components/button';
import { CopyCheck, FileText, Trash2, Undo2 } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LineFile } from '@/upload-line';
import {
  duplicateWarning,
  duplicateWarningOf,
  duplicatesHeader,
  statusText,
} from '@/upload-panel-view';
import type { UploadLine } from '@/upload-line';

type Duplicate = Extract<LineFile, { state: 'duplicate' }>;
type Skipped = Extract<LineFile, { state: 'skipped' }>;
type Trashed = Extract<LineFile, { state: 'trashed' }>;
type Done = Extract<LineFile, { state: 'done' }>;

/** A Duplicate's warning sentence, its titles and the trash as links; `inline` within a line. */
export function Warning({
  parts,
  className = 'text-xs text-ink-2',
  inline = false,
}: {
  parts: ReturnType<typeof duplicateWarning>;
  className?: string;
  inline?: boolean;
}) {
  const Sentence = inline ? 'span' : 'p';
  return (
    <Sentence className={className}>
      {parts.map((part) =>
        typeof part === 'string' ? (
          part
        ) : (
          <Link
            key={part.href}
            href={part.href}
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            {part.text}
          </Link>
        ),
      )}
    </Sentence>
  );
}

/**
 * An amber row of the upload panel for a file whose bytes already exist: the copy icon, its name,
 * the warning sentence under it, and what may be done about it (`children`).
 */
function AmberRow({
  state,
  name,
  parts,
  children,
}: {
  state: LineFile['state'];
  name: string;
  parts: ReturnType<typeof duplicateWarning>;
  children: ReactNode;
}) {
  return (
    <li data-upload={state} className="flex items-start gap-3 bg-warning/8 px-4 py-3">
      <CopyCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium" title={name}>
          {name}
        </div>
        <Warning parts={parts} />
        {children}
      </div>
    </li>
  );
}

/**
 * A Duplicate in the upload panel, waiting for an answer: amber, its warning under its name (the
 * kept document's title, and the trash when the match is there, as links; or the other file of
 * the line it matches), and Skip / Upload anyway.
 */
export function DuplicateRow({
  file,
  onSkip,
  onUploadAnyway,
}: {
  file: Duplicate;
  onSkip: () => void;
  onUploadAnyway: () => void;
}) {
  const name = file.file.name;
  return (
    <AmberRow state={file.state} name={name} parts={duplicateWarningOf(file)}>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant="primary" aria-label={`Skip ${name}`} onClick={onSkip}>
          Skip
        </Button>
        <Button size="sm" aria-label={`Upload ${name} anyway`} onClick={onUploadAnyway}>
          Upload anyway
        </Button>
      </div>
    </AmberRow>
  );
}

/**
 * A file saved although its bytes already existed (the check before sending couldn't run, and the
 * api's answer named the match): amber, "This file already existed. …" under its name, and Move
 * the new copy to the trash, with why it failed the last time, if it did.
 */
export function ExistedRow({
  file,
  alreadyExisted,
  onTrashNewCopy,
}: {
  file: Done;
  alreadyExisted: NonNullable<Done['alreadyExisted']>;
  onTrashNewCopy: () => void;
}) {
  return (
    <AmberRow
      state={file.state}
      name={file.file.name}
      parts={duplicateWarning(alreadyExisted, true)}
    >
      {file.note !== undefined && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {file.note}
        </p>
      )}
      <div className="mt-2">
        <Button size="sm" onClick={onTrashNewCopy}>
          <Trash2 />
          Move the new copy to the trash
        </Button>
      </div>
    </AmberRow>
  );
}

/**
 * A finished file nothing was kept of: a skipped Duplicate, struck through with a button to upload
 * it after all (a wrong Skip is easy to undo); or a new copy moved to the trash, struck through
 * with nothing more to do (uploading it again would only make another copy).
 */
export function SkippedRow({
  file,
  onUploadAfterAll,
}: {
  file: Skipped | Trashed;
  onUploadAfterAll: () => void;
}) {
  const name = file.file.name;
  return (
    <li data-upload={file.state} className="flex items-center gap-3 px-4 py-2.5 text-ink-3">
      <FileText aria-hidden className="size-5 shrink-0" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm line-through" title={name}>
          {name}
        </div>
        <div className="text-xs">{statusText(file)}</div>
      </div>
      {file.state === 'skipped' && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Upload ${name} after all`}
          title="Upload after all"
          onClick={onUploadAfterAll}
        >
          <Undo2 />
        </Button>
      )}
    </li>
  );
}

/**
 * The Duplicates' header on the folded panel (the phone's bottom sheet starts folded): how many
 * files already exist, Review, and Skip all from 2 of them, so a whole batch can be answered without
 * unfolding. Nothing while no Duplicate waits.
 */
export function FoldedDuplicates({
  line,
  onSkipAll,
  onReview,
}: {
  line: UploadLine;
  onSkipAll: () => void;
  onReview: () => void;
}) {
  const header = duplicatesHeader(line);
  if (!header) return null;
  return (
    <div
      data-upload-duplicates
      className="flex items-center gap-3 border-t border-line bg-warning/8 px-4 py-2"
    >
      <CopyCheck aria-hidden className="size-4 shrink-0 text-warning" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-2">{header.text}</span>
      <Button size="sm" variant="ghost" onClick={onReview}>
        Review
      </Button>
      {header.skipAll && (
        <Button size="sm" variant="primary" onClick={onSkipAll}>
          Skip all
        </Button>
      )}
    </div>
  );
}
