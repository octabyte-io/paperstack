'use client';

import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useUploads } from '@/components/uploads/upload-provider';
import type { Document } from '@/document-list';
import type { Drop } from '@/file-drop';
import { type Folder, type FolderTree, placeName } from '@/folder-tree';
import { pickerAccept, type UploadLimits } from '@/upload-limits';

/**
 * Uploading into the place on show, the open folder `openFolderId` (none: the top): each drop or
 * pick joins the upload line checked against `limits`, landing there, and each document saved
 * there goes to `onSavedHere` (not while `filtering`: a new document has no tags, so never matches
 * a filter), and the id of each one whose new copy the upload panel moved to the trash to
 * `onTrashedHere`. `uploadedHere` counts those kept since `folders` (whose counts don't know of
 * them) last loaded. `openPicker` opens the file picker, `pickerInput` is its hidden input to render.
 * `uploads` and `add` are `undefined` for someone who may not upload (no `UploadProvider`), or
 * whose level doesn't allow uploading here (`mayUpload` false), and there is no input then.
 */
export function useUploadPlace({
  folders,
  tree,
  openFolderId,
  limits,
  filtering,
  mayUpload,
  onSavedHere,
  onTrashedHere,
}: {
  folders: readonly Folder[];
  tree: FolderTree;
  openFolderId: string | undefined;
  limits: UploadLimits;
  filtering: boolean;
  /** Whether the person's level in the place on show allows uploading (Upload there). */
  mayUpload: boolean;
  onSavedHere: (document: Document) => void;
  onTrashedHere: (id: string) => void;
}) {
  const [uploaded, setUploaded] = useState({ since: folders, count: 0 });
  const uploadedHere = uploaded.since === folders ? uploaded.count : 0;
  const uploadsAnywhere = useUploads(
    useMemo(() => {
      /** Counts one more (or, `by` -1, one fewer) of the documents uploaded here. */
      const count = (by: number) => {
        setUploaded((last) => ({
          since: folders,
          count: (last.since === folders ? last.count : 0) + by,
        }));
      };
      return {
        saved: (document: Document) => {
          if (document.folder?.id !== openFolderId) return;
          count(1);
          if (!filtering) onSavedHere(document);
        },
        trashed: (document: Document) => {
          if (document.folder?.id !== openFolderId) return;
          count(-1);
          onTrashedHere(document.id);
        },
      };
    }, [folders, openFolderId, filtering, onSavedHere, onTrashedHere]),
  );
  const uploads = mayUpload ? uploadsAnywhere : undefined;
  // Where uploads from this page go, named for the message if that folder is deleted meanwhile.
  const uploadFolder = useMemo(
    () =>
      openFolderId === undefined
        ? undefined
        : { id: openFolderId, name: placeName(tree.find(openFolderId)) },
    [openFolderId, tree],
  );
  const add = useMemo(
    () =>
      uploads &&
      ((drop: Drop) => {
        uploads.add(drop, limits, uploadFolder);
      }),
    [uploads, limits, uploadFolder],
  );
  const picker = useRef<HTMLInputElement>(null);
  const openPicker = useCallback(() => {
    picker.current?.click();
  }, []);
  const pickerInput: ReactNode = add && (
    <input
      ref={picker}
      type="file"
      multiple
      hidden
      accept={pickerAccept(limits.allowedTypes)}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = ''; // Picking the same files again still counts as a change.
        add({ files, folders: 0 });
      }}
    />
  );
  return { uploads, add, openPicker, pickerInput, uploadedHere };
}
