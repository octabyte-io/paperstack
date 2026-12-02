'use client';

import { ActionBox } from '@paperstack/ui/components/action-box';
import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { TextField } from '@paperstack/ui/components/text-field';
import { FileUp, LoaderCircle, Upload } from 'lucide-react';
import { type DragEvent, useRef } from 'react';
import { type PickedVersion, useVersionUpload } from '@/components/documents/use-version-upload';
import { VersionDuplicateWarning } from '@/components/documents/version-duplicate-warning';
import { formatSize } from '@/document-format';
import type { Document } from '@/document-list';
import { pickerAccept, type UploadLimits, uploadHint } from '@/upload-limits';
import { canUpload, noteCounter, type SavedVersion, type VersionUpload } from '@/version-upload';

const label = 'Upload new version';

/** The browser's file as the pop-up holds it. */
const picked = (blob: File): PickedVersion => ({ name: blob.name, size: blob.size, blob });

/** The pop-up's middle while it is open: the file, the Change note, then progress or what failed. */
function Contents({
  upload,
  act,
  limits,
}: {
  upload: Exclude<VersionUpload<PickedVersion>, { state: 'closed' }>;
  act: ReturnType<typeof useVersionUpload>['act'];
  limits: UploadLimits;
}) {
  const input = useRef<HTMLInputElement>(null);
  const sending = upload.state === 'sending';
  const counter = noteCounter(upload.note);
  const take = (blob: File | undefined) => {
    if (blob) act({ type: 'picked', file: picked(blob) });
  };
  const dropped = (event: DragEvent) => {
    event.preventDefault(); // Taken here, so the page's own drop area leaves it alone.
    if (!sending) take(event.dataTransfer.files[0]);
  };
  return (
    <div className="mx-4 flex flex-col gap-4 rounded-panel border border-line bg-surface p-4">
      <ActionBox
        icon={FileUp}
        title={upload.file ? upload.file.name : 'Choose a file or drop it here'}
        className="py-6"
        disabled={sending}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
        }}
        onDrop={dropped}
      >
        {upload.file
          ? `${formatSize(upload.file.size)} · Click to choose another`
          : uploadHint(limits)}
      </ActionBox>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="File for the new version"
        accept={pickerAccept(limits.allowedTypes)}
        onChange={(event) => {
          take(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {/* What is known about the picked file shows here, between the file and Upload. */}
      {upload.state === 'choosing' && upload.problem !== undefined && (
        <Alert title="This file can't be uploaded">{upload.problem}</Alert>
      )}
      {upload.state === 'choosing' && upload.warning && (
        <VersionDuplicateWarning
          warning={upload.warning}
          on={{
            chooseAnother: () => input.current?.click(),
            restore: () => {
              act({ type: 'restoreChosen' });
            },
            uploadAnyway: () => {
              act({ type: 'uploadedAnyway' });
            },
            cancel: () => {
              act({ type: 'warningCancelled' });
            },
          }}
        />
      )}
      <TextField
        name="changeNote"
        label="What changed? (optional)"
        autoComplete="off"
        disabled={sending}
        value={upload.note}
        labelAside={
          counter && (
            <span className={`tabular-nums ${counter.over ? 'text-danger' : ''}`}>
              {counter.text}
            </span>
          )
        }
        onChange={(event) => {
          act({ type: 'noted', note: event.target.value });
        }}
      />
      {sending && (
        <div className="flex items-center gap-3">
          <ProgressBar value={upload.sent} label={`Uploading ${upload.file.name}`} />
          <span className="shrink-0 text-xs text-ink-2 tabular-nums">
            {Math.round(upload.sent * 100)}%
          </span>
          <Button
            size="sm"
            onClick={() => {
              act({ type: 'cancelled' });
            }}
          >
            Cancel
          </Button>
        </div>
      )}
      {upload.state === 'failed' && (
        <Alert title="The new version wasn't saved">{upload.message}</Alert>
      )}
    </div>
  );
}

/**
 * The details panel header's "Upload new version" button, for someone who may edit, and the
 * pop-up it opens (a centred dialog on desktop, a sheet rising from the bottom on phones): pick or
 * drop a file (checked at once for being a Duplicate, with a warning in place when it is; Upload
 * waits for the check), type an optional Change note, then Upload, with progress and Cancel inside. Retry
 * shows when trying again could help. Once saved, the pop-up closes and `onUploaded` gets the
 * document with its toast's words. A file the same as an older version offers Restore vN, which
 * closes the pop-up and hands that version's number to `onRestore`. Glass on the frame only; its
 * contents stay solid. `labelled` names the button in words beside its icon (the icon alone on
 * phones), as the document page's header shows it.
 */
export function UploadNewVersion({
  document,
  limits,
  onUploaded,
  onRestore,
  disabled = false,
  labelled = false,
}: {
  document: Document;
  limits: UploadLimits;
  onUploaded: (uploaded: SavedVersion) => void;
  /** Restores version `number` of the document (Restoring a version). */
  onRestore: (number: number) => void;
  /** Greys the button out, such as while a version is being restored. */
  disabled?: boolean;
  labelled?: boolean;
}) {
  const { upload, act, canHandOver } = useVersionUpload(onUploaded, onRestore);
  const sending = upload.state === 'sending';
  // Upload pressed while the picked file is still being checked waits for the check.
  const waiting = upload.state === 'choosing' && upload.waiting === true;
  // Closing while sending hands the upload to the upload panel; with no panel to take it, it can't.
  const busy = sending && !canHandOver;
  const retry = upload.state === 'failed' && upload.canRetry;
  return (
    <>
      <Button
        variant={labelled ? 'secondary' : 'ghost'}
        size={labelled ? 'md' : 'icon'}
        aria-label={label}
        title={label}
        disabled={disabled}
        className={labelled ? 'max-sm:size-10 max-sm:px-0' : undefined}
        onClick={() => {
          act({ type: 'opened', documentId: document.id, limits });
        }}
      >
        <Upload aria-hidden strokeWidth={1.75} />
        {labelled && <span className="max-sm:hidden">{label}</span>}
      </Button>
      <SheetDialog
        open={upload.state !== 'closed'}
        title={label}
        description={document.title}
        busy={busy}
        onClose={() => {
          act({ type: 'closed' });
        }}
        footer={
          <>
            <Button
              disabled={busy}
              onClick={() => {
                act({ type: 'closed' });
              }}
            >
              Close
            </Button>
            <Button
              variant="primary"
              disabled={waiting || (!retry && !canUpload(upload))}
              focusableWhenDisabled
              onClick={() => {
                act({ type: retry ? 'retried' : 'uploaded' });
              }}
            >
              {(sending || waiting) && <LoaderCircle className="animate-spin" />}
              {retry ? 'Retry' : 'Upload'}
            </Button>
          </>
        }
      >
        {upload.state !== 'closed' && <Contents upload={upload} act={act} limits={limits} />}
      </SheetDialog>
    </>
  );
}
