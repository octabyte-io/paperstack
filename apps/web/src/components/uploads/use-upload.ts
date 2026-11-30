'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findDuplicates, fingerprintInWorker } from '@/components/uploads/check-file';
import { runApiAction } from '@/components/api-action';
import { sendUpload, sendVersion, type UploadListener } from '@/components/uploads/send-upload';
import { useLeaveWarning } from '@/components/uploads/use-page-guards';
import { useLatestCallback } from '@/components/use-latest-callback';
import type { Document } from '@/document-list';
import { moveToTrashOutcome } from '@/document-trash';
import type { Drop } from '@/file-drop';
import { refreshPage } from '@/lib/api/not-allowed';
import { goToSignIn } from '@/lib/api/session-ended';
import { type FileFacts } from '@/upload-answer';
import {
  emptyLine,
  isRunning,
  type LineChange,
  type LineEvent,
  type LineFile,
  nextLine,
  type UploadLine,
} from '@/upload-line';
import type { UploadLimits } from '@/upload-limits';
import { closesByItself, type ReviewAnswer } from '@/upload-panel-view';
import type { VersionUploadChange } from '@/version-upload';

/** Where an upload goes: one of the organization's folders, by id, with its name for messages. */
export interface UploadFolder {
  id: string;
  name: string;
}

/**
 * A picked file as the line holds it: the browser's file, and the folder it goes into (none: the
 * top); for a new version of a document, its Change note.
 */
interface Outgoing extends FileFacts {
  blob: File;
  folder: UploadFolder | undefined;
  note?: string;
}

/** A new version still sending that its pop-up hands over as it closes. */
export type HandedOverVersion = NonNullable<
  VersionUploadChange<FileFacts & { blob: File }>['handOver']
>;

/** What the upload of file `id` tells the line as it goes, and how it ended. */
function listenerFor(
  id: string,
  act: (event: LineEvent<Outgoing>) => void,
  requests: Map<string, { cancel: () => void }>,
): UploadListener {
  return {
    progress: (sent) => {
      act({ type: 'progress', id, sent });
    },
    finished: (outcome) => {
      requests.delete(id);
      act({ type: 'finished', id, outcome });
    },
  };
}

/** How long the panel stays after a batch where every file worked. */
const closeAfterMs = 4000;

/**
 * The upload line at work: how to add a drop or pick, the line's state, the panel's ×, and the
 * browser's "Leave site?" while files run. It works out the fingerprints the line asks for (in a
 * Web Worker), asks the api the Duplicate checks it asks for, sends the files it starts, and tells
 * it how each one goes; `onSaved` gets each document the api has kept, `onVersionSaved` each
 * document a new version handed over by its pop-up was saved to (with the reply's matches), and `onTrashed` each new copy
 * moved to the trash because its file already existed. When the line says so, it sends
 * the page to sign-in (with the leave warning off first) or soft-refreshes it. A clean batch
 * closes by itself only while the person is on Documents (`away` is false), so one that ends
 * elsewhere stays until they come back or close it. The rules all live in the line.
 */
export function useUpload(
  onSaved: (document: Document) => void,
  onTrashed: (document: Document) => void,
  onVersionSaved: (saved: NonNullable<LineChange['savedVersion']>) => void,
  away: boolean,
) {
  // The line as of the last event, read by the senders' callbacks; `line` is what the panel shows.
  const current = useRef<UploadLine<Outgoing>>(emptyLine);
  const [line, setLine] = useState<UploadLine<Outgoing>>(emptyLine);
  const requests = useRef(new Map<string, { cancel: () => void }>());
  const stopLeaveWarning = useLeaveWarning(isRunning(line));

  function change(event: LineEvent<Outgoing>) {
    const {
      line: next,
      start,
      fingerprint = [],
      check = [],
      stop = [],
      saved,
      savedVersion,
      trash = [],
      signIn,
      refresh,
    } = nextLine(current.current, event);
    current.current = next;
    setLine(next);
    for (const id of stop) {
      requests.current.get(id)?.cancel();
      requests.current.delete(id);
    }
    if (saved) onSaved(saved);
    if (savedVersion) onVersionSaved(savedVersion);
    if (signIn) {
      stopLeaveWarning();
      goToSignIn();
    }
    if (refresh) refreshPage();
    for (const file of fingerprint) fingerprintOf(file);
    for (const { id, sha256 } of check) {
      void findDuplicates(sha256).then((duplicateOf) => {
        change({ type: 'checked', id, duplicateOf });
      });
    }
    for (const file of start) send(file);
    for (const { id, document } of trash) moveToTrash(id, document);
  }

  function moveToTrash(id: string, document: Document) {
    void runApiAction(
      (api) => api.DELETE('/api/v1/documents/{id}', { params: { path: { id: document.id } } }),
      moveToTrashOutcome,
    ).then((outcome) => {
      if (outcome.kind === 'failed') change({ type: 'newCopyNotTrashed', id, note: outcome.note });
      else onTrashed(document);
    });
  }

  function fingerprintOf({ id, file }: LineFile<Outgoing>) {
    const work = fingerprintInWorker(file.blob);
    requests.current.set(id, work);
    void work.result.then((sha256) => {
      requests.current.delete(id);
      change({ type: 'fingerprinted', id, sha256 });
    });
  }

  function send({ id, file }: LineFile<Outgoing>) {
    const listener = listenerFor(id, change, requests.current);
    const request = file.newVersionOf
      ? sendVersion(file.newVersionOf, file.blob, file.note ?? '', listener)
      : sendUpload(file.blob, file.folder?.id, listener);
    requests.current.set(id, request);
  }

  // The same from render to render, so the actions made from it stay put too.
  const act = useLatestCallback(change);

  /** Stops whatever is still sending and empties the line. */
  const close = useCallback(() => {
    act({ type: 'closed' });
  }, [act]);

  // While the line is paused for too many uploads, it hears each second go by.
  const { pausedFor } = line;
  useEffect(() => {
    if (pausedFor === undefined) return;
    const timer = setTimeout(() => {
      act({ type: 'pauseTicked' });
    }, 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [pausedFor, act]);

  useEffect(() => {
    if (!closesByItself(line, away)) return;
    const timer = setTimeout(close, closeAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [line, away, close]);

  /**
   * Takes over a new version still sending, which its pop-up hands over as it closes: it joins the
   * line as it is, and `request` cancels it. Returns what its upload must tell from now on.
   */
  const handOver = useCallback(
    (
      { documentId, file, note, sent, limits, anyway }: HandedOverVersion,
      request: { cancel: () => void },
    ): UploadListener => {
      const { name, size, blob } = file;
      const outgoing = { name, size, blob, folder: undefined, newVersionOf: documentId, note };
      act({ type: 'handedOver', file: outgoing, sent, limits, ...(anyway && { anyway }) });
      const id = String(current.current.added);
      requests.current.set(id, request);
      return listenerFor(id, act, requests.current);
    },
    [act],
  );

  /**
   * Adds a drop's or pick's files to the end of the line, checked against `limits`, each to go
   * into `folder` (none: the top); its folders are left out with a note.
   */
  const add = useCallback(
    ({ files, folders }: Drop, limits: UploadLimits, folder: UploadFolder | undefined) => {
      if (files.length === 0 && folders === 0) return;
      const outgoing = files.map((blob) => ({ name: blob.name, size: blob.size, blob, folder }));
      act({ type: 'picked', files: outgoing, folders, limits });
    },
    [act],
  );

  return {
    line,
    close,
    add,
    handOver,
    /**
     * What the panel's buttons do: a Duplicate's Skip and Upload anyway (on its row or in the Review
     * panel), a skipped one's Upload after all, a saved one's Move the new copy to the trash, a
     * file's Retry and ×, and the footer's buttons.
     */
    actions: useMemo(
      () => ({
        skip: (id: string) => {
          act({ type: 'skipped', id });
        },
        uploadAnyway: (id: string) => {
          act({ type: 'uploadedAnyway', id });
        },
        uploadAfterAll: (id: string) => {
          act({ type: 'uploadedAfterAll', id });
        },
        trashNewCopy: (id: string) => {
          act({ type: 'trashedNewCopy', id });
        },
        skipAllDuplicates: () => {
          act({ type: 'skippedAllDuplicates' });
        },
        uploadAllAnyway: () => {
          act({ type: 'uploadedAllAnyway' });
        },
        answerReview: (answer: ReviewAnswer) => {
          act(answer);
        },
        retry: (id: string) => {
          act({ type: 'retried', id });
        },
        cancel: (id: string) => {
          act({ type: 'cancelled', id });
        },
        retryAllFailed: () => {
          act({ type: 'retriedAllFailed' });
        },
        clearFinished: () => {
          act({ type: 'clearedFinished' });
        },
        cancelAll: () => {
          act({ type: 'cancelledAll' });
        },
      }),
      [act],
    ),
  };
}
