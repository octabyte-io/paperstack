'use client';

import { Toast } from '@paperstack/ui/components/toast';
import { useCallback, useMemo, useState } from 'react';
import { Warning } from '@/components/uploads/duplicate-rows';
import { useUploads } from '@/components/uploads/upload-provider';
import { useLatestCallback } from '@/components/use-latest-callback';
import type { Document } from '@/document-list';
import type { UploadLimits } from '@/upload-limits';
import type { SavedVersion } from '@/version-upload';

/**
 * What the Documents page does after "Upload new version": the saved document goes to `saved`
 * (the row and panel show it at once) and a "Version N uploaded · History" toast shows ("Saved as
 * v3. Same file as v1" when the api's reply named a match the check before sending missed), whose
 * History hands the document to `showHistory` (the document page's Versions tab). `newVersions` is
 * what the document page needs to offer adding a version within `limits`. A new version whose
 * pop-up was closed while it was sending, and that the upload panel finished, does the same.
 */
export function useVersionToast({
  limits,
  saved,
  showHistory,
}: {
  limits: UploadLimits;
  saved: (document: Document) => void;
  showHistory: (document: Document) => void;
}) {
  const [toast, setToast] = useState<SavedVersion>();
  const closeToast = useCallback(() => {
    setToast(undefined);
  }, []);
  const onUploaded = (uploaded: SavedVersion) => {
    saved(uploaded.document);
    setToast(uploaded);
  };
  const newVersions = { limits, onUploaded };
  // The same from render to render, so the upload panel's listener stays put.
  const versionSaved = useLatestCallback(onUploaded);
  useUploads(useMemo(() => ({ versionSaved }), [versionSaved]));
  const view = toast && (
    <Toast
      key={`${toast.document.id}:${String(toast.document.versionNumber)}`}
      onClose={closeToast}
      actions={[
        {
          label: 'History',
          onClick: () => {
            showHistory(toast.document);
            closeToast();
          },
        },
      ]}
    >
      {toast.toast}
      {toast.sameFile && (
        <>
          {' '}
          <Warning parts={toast.sameFile} inline className="" />
        </>
      )}
    </Toast>
  );
  return { newVersions, toast: view };
}
