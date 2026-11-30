'use client';

import { useRef, useState } from 'react';
import { findDuplicates, fingerprintInWorker } from '@/components/uploads/check-file';
import { sendVersion, type UploadListener } from '@/components/uploads/send-upload';
import { useUploadHandOver } from '@/components/uploads/upload-provider';
import { useLeaveWarning } from '@/components/uploads/use-page-guards';
import { useLatestCallback } from '@/components/use-latest-callback';
import { refreshPage } from '@/lib/api/not-allowed';
import { goToSignIn } from '@/lib/api/session-ended';
import type { FileFacts } from '@/upload-answer';
import {
  closedUpload,
  nextVersionUpload,
  type SavedVersion,
  type VersionUpload,
  type VersionUploadEvent,
} from '@/version-upload';

/** A picked file as the pop-up holds it: the browser's file, with its name and size. */
export interface PickedVersion extends FileFacts {
  blob: File;
}

/**
 * The "Upload new version" pop-up at work: its state, and how to tell it what happened. It checks
 * each picked file for being a Duplicate (its fingerprint worked out in a Web Worker, then the api's
 * duplicate check; a failure of either answers nothing), sends the file and note the rules ask
 * for, stops a cancelled upload, hands each saved document with its toast's words to
 * `onUploaded`, hands the older version chosen with Restore vN to `onRestore`, and goes to sign-in or soft-refreshes the page when the rules
 * say so. Closing while sending hands the upload to the upload panel, as it is, when there is one
 * (`canHandOver`, for someone who may upload); else the pop-up stays open until it ends. The
 * browser's "Leave site?" shows while a file is sending. The rules all live in `version-upload.ts`.
 */
export function useVersionUpload(
  onUploaded: (uploaded: SavedVersion) => void,
  onRestore: (number: number) => void,
) {
  // The pop-up as of the last event, read by the sender's callbacks; `upload` is what it shows.
  const current = useRef<VersionUpload<PickedVersion>>(closedUpload);
  const [upload, setUpload] = useState<VersionUpload<PickedVersion>>(closedUpload);
  // The check of the picked file under way, stopped when another file is picked or on close.
  const checking = useRef<{ cancel: () => void } | undefined>(undefined);
  // The upload under way: how to cancel it, and who hears how it goes (the pop-up, until handed over).
  const request = useRef<{ cancel: () => void; listener: UploadListener } | undefined>(undefined);
  const handTo = useUploadHandOver();
  const stopLeaveWarning = useLeaveWarning(upload.state === 'sending');

  function change(event: VersionUploadEvent<PickedVersion>) {
    const {
      upload: next,
      check,
      send,
      restore,
      stop,
      handOver,
      uploaded,
      signIn,
      refresh,
    } = nextVersionUpload(current.current, event);
    current.current = next;
    setUpload(next);
    if (check || next.state === 'closed') {
      checking.current?.cancel();
      checking.current = undefined;
    }
    if (check) checkFile(check);
    if (stop) {
      request.current?.cancel();
      request.current = undefined;
    }
    if (handOver && handTo && request.current) {
      request.current.listener = handTo(handOver, request.current);
      request.current = undefined;
    }
    if (send) {
      // Its events go through `under.listener`, which the upload panel takes over on hand-over.
      const under: { cancel: () => void; listener: UploadListener } = {
        cancel: () => undefined,
        listener: {
          progress: (sent) => {
            change({ type: 'progress', sent });
          },
          finished: (outcome) => {
            request.current = undefined;
            change({ type: 'finished', outcome });
          },
        },
      };
      under.cancel = sendVersion(send.documentId, send.file.blob, send.note, {
        progress: (sent) => {
          under.listener.progress(sent);
        },
        finished: (outcome) => {
          under.listener.finished(outcome);
        },
      }).cancel;
      request.current = under;
    }
    if (uploaded) onUploaded(uploaded);
    if (restore) onRestore(restore.number);
    if (signIn) {
      stopLeaveWarning();
      goToSignIn();
    }
    if (refresh) refreshPage();
  }

  function checkFile(file: PickedVersion) {
    const fingerprint = fingerprintInWorker(file.blob);
    let cancelled = false;
    checking.current = {
      cancel: () => {
        cancelled = true;
        fingerprint.cancel();
      },
    };
    void fingerprint.result
      .then((sha256) => (sha256 === undefined ? undefined : findDuplicates(sha256)))
      .then((duplicateOf) => {
        if (!cancelled) change({ type: 'checked', file, duplicateOf });
      });
  }

  const act = useLatestCallback(change);

  return { upload, act, canHandOver: handTo !== undefined };
}
