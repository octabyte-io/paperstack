'use client';

import { useCallback, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { type PanelNotice, PanelNoticeToast } from '@/components/documents/panel-notice';
import { readDocument } from '@/components/documents/read-document';
import type { Document } from '@/document-list';
import { restoredLine, restoreVersionOutcome } from '@/version-restore';

/** One version of one document: a restore's under way, or the one just restored. */
interface DocumentVersion {
  documentId: string;
  number: number;
}

/** What the Versions tab of one document needs to offer Restore. */
export interface VersionRestore {
  /** The version being restored, while one of this document's is. */
  running: number | undefined;
  /** The version just restored as the newest, which glows on top. */
  fresh: number | undefined;
  /** Restores version `number`; Undo then restores `newest`, the version newest when it was asked. */
  restore: (number: number, newest: number) => void;
}

/**
 * Restoring versions from the details panel: one at a time, with no box asking first. Once done,
 * `onRestored` gets the document with its new version on top, and a "v1 restored as v4" toast
 * shows with Undo, which restores the version that was newest when Restore was clicked. A failure
 * shows a red toast with Try again; a version that became the newest meanwhile reads the document
 * again (to `onRestored`) and loads the history again (`refreshes` counts those). Render `toast`
 * once; `forDocument` is what one document's Versions tab gets.
 */
export function useVersionRestore(onRestored: (document: Document) => void) {
  const [running, setRunning] = useState<DocumentVersion>();
  const [fresh, setFresh] = useState<DocumentVersion>();
  const [note, setNote] = useState<{ notice: PanelNotice; key: number }>();
  const [refreshes, setRefreshes] = useState(0);
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);
  const show = (notice: PanelNotice) => {
    setNote((last) => ({ notice, key: (last?.key ?? 0) + 1 }));
  };

  /** Reads the document again, for its row and panel, and loads its history again. */
  const refresh = (documentId: string) => {
    void readDocument(documentId).then(({ document }) => {
      if (document) onRestored(document);
      setRefreshes((count) => count + 1);
    });
  };

  const restore = (documentId: string, number: number, newest: number) => {
    setNote(undefined);
    setRunning({ documentId, number });
    void runApiAction(
      (api) =>
        api.POST('/api/v1/documents/{id}/versions/{number}/restore', {
          params: { path: { id: documentId, number: String(number) } },
        }),
      (status, body) => restoreVersionOutcome(number, status, body),
    ).then((outcome) => {
      setRunning(undefined);
      if (outcome.kind === 'restored') {
        const { document } = outcome;
        setFresh({ documentId, number: document.versionNumber });
        onRestored(document);
        show({
          kind: 'undo',
          text: restoredLine(number, document),
          onUndo: () => {
            restore(documentId, newest, document.versionNumber);
          },
        });
      } else if (outcome.kind === 'current') {
        refresh(documentId);
      } else {
        show({
          kind: 'error',
          message: outcome.message,
          action: {
            label: 'Try again',
            onClick: () => {
              restore(documentId, number, newest);
            },
          },
        });
      }
    });
  };

  const forDocument = (documentId: string): VersionRestore => ({
    running: running?.documentId === documentId ? running.number : undefined,
    fresh: fresh?.documentId === documentId ? fresh.number : undefined,
    restore: (number, newest) => {
      if (!running) restore(documentId, number, newest);
    },
  });

  const toast = (
    <PanelNoticeToast note={note?.notice} noteKey={String(note?.key)} onClose={closeNote} />
  );
  return { forDocument, refreshes, toast };
}
