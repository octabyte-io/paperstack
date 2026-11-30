'use client';

import { usePathname } from 'next/navigation';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useRecentFolders } from '@/components/folders/recent-folders-provider';
import type { UploadListener as SendListener } from '@/components/uploads/send-upload';
import { UploadPanel } from '@/components/uploads/upload-panel';
import { useIgnoreStrayDrops } from '@/components/uploads/use-page-guards';
import {
  type HandedOverVersion,
  type UploadFolder,
  useUpload,
} from '@/components/uploads/use-upload';
import type { Document } from '@/document-list';
import type { Drop } from '@/file-drop';
import { isDocumentsPage } from '@/folder-tree';
import { signOutQuestion } from '@/upload-leaving';
import type { UploadLimits } from '@/upload-limits';
import { type SavedVersion, withSavedMessage } from '@/version-upload';

/**
 * What a page hears of uploads: each document saved, each new copy moved to the trash, and each
 * new version handed over by its pop-up once saved (the document, with its toast's words).
 */
interface UploadListener {
  saved?: (document: Document) => void;
  trashed?: (document: Document) => void;
  versionSaved?: (uploaded: SavedVersion) => void;
}

/** What the Documents page can do with uploads. */
interface Uploads {
  /**
   * Adds a drop's or pick's files to the upload line, checked against `limits`, to go into
   * `folder` (none: the top); folders are left out with a note.
   */
  add: (drop: Drop, limits: UploadLimits, folder: UploadFolder | undefined) => void;
  /**
   * Tells `listener` of each document saved, and each new copy moved to the trash, from now on;
   * returns how to stop.
   */
  subscribe: (listener: UploadListener) => () => void;
  /**
   * Takes over a new version still sending from its pop-up as it closes, without sending it again
   * (`request` cancels it); returns what its upload must tell from now on.
   */
  handOver: (version: HandedOverVersion, request: { cancel: () => void }) => SendListener;
}

/** What Sign out needs to know: what to ask first while uploads run, and how to stop them. */
interface Leaving {
  /** "2 uploads are still running. ..."; nothing when nothing runs. */
  question?: string;
  /** Stops every upload still sending or waiting. */
  stop: () => void;
}

const UploadContext = createContext<Uploads | undefined>(undefined);
const LeavingContext = createContext<Leaving | undefined>(undefined);

/**
 * Uploads for someone whose role holds the upload action (`mayUpload`): owns the upload line and
 * the upload panel, and offers the Documents page adding files and each saved document. Held by
 * the layout the signed-in pages share, so uploads keep going from page to page. For anyone else
 * it adds no uploads, no panel and no warnings. On every page, for everyone, a file dropped where
 * no drop area takes it is ignored, so the browser never opens it in place of PaperStack.
 */
export function UploadProvider({
  mayUpload,
  children,
}: {
  mayUpload: boolean;
  children: ReactNode;
}) {
  // Once on, uploads stay on until the next full page load. So when a soft refresh takes the upload
  // action away mid-batch (the role was changed to Viewer), the files already sending finish on
  // their own and the panel shows what failed; the leave and sign-out warnings stay on only while
  // those files finish. Nothing new can be added.
  const [active, setActive] = useState(mayUpload);
  if (mayUpload && !active) setActive(true);
  useIgnoreStrayDrops();
  return active ? <ActiveUploads mayUpload={mayUpload}>{children}</ActiveUploads> : children;
}

function ActiveUploads({ mayUpload, children }: { mayUpload: boolean; children: ReactNode }) {
  const onDocuments = isDocumentsPage(usePathname());
  const listeners = useRef(new Set<UploadListener>());
  const recent = useRecentFolders();
  const upload = useUpload(
    (document) => {
      if (document.folder) recent.remember(document.folder.id);
      for (const listener of listeners.current) listener.saved?.(document);
    },
    (document) => {
      for (const listener of listeners.current) listener.trashed?.(document);
    },
    (saved) => {
      const uploaded = withSavedMessage(saved);
      for (const listener of listeners.current) listener.versionSaved?.(uploaded);
    },
    !onDocuments,
  );
  const subscribe = useCallback((listener: UploadListener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  const uploads = useMemo(
    () => (mayUpload ? { add: upload.add, subscribe, handOver: upload.handOver } : undefined),
    [mayUpload, upload.add, subscribe, upload.handOver],
  );
  const question = signOutQuestion(upload.line);
  const leaving = useMemo(() => ({ question, stop: upload.close }), [question, upload.close]);
  return (
    <UploadContext value={uploads}>
      <LeavingContext value={leaving}>
        {children}
        <UploadPanel
          line={upload.line}
          handlers={upload.actions}
          away={!onDocuments}
          onClose={upload.close}
        />
      </LeavingContext>
    </UploadContext>
  );
}

/** What Sign out must ask first and how to stop uploads; `undefined` for someone who may not upload. */
export function useLeaving(): Leaving | undefined {
  return useContext(LeavingContext);
}

/**
 * How a new version still sending is handed to the upload panel as its pop-up closes; `undefined`
 * outside an `UploadProvider` (someone who may not upload).
 */
export function useUploadHandOver(): Uploads['handOver'] | undefined {
  return useContext(UploadContext)?.handOver;
}

/**
 * The uploads, with `listener` told of each document saved, and each new copy moved to the trash,
 * while the caller is shown; `undefined` outside an `UploadProvider` (someone who may not upload).
 */
export function useUploads(listener: UploadListener): Uploads | undefined {
  const uploads = useContext(UploadContext);
  useEffect(() => uploads?.subscribe(listener), [uploads, listener]);
  return uploads;
}
