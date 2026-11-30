'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  showPanelAddress,
  showsPreview,
  showViewerAddress,
  stepViewerAddress,
} from '@/document-link';
import { type Document, detailsAfterSave } from '@/document-list';
import type { Version } from '@/version-history';

/**
 * An older version the viewer shows: its document, its number as the address writes it, and the
 * version itself once known (opening from the Versions tab knows it; a link only names it).
 */
export interface OlderVersion {
  documentId: string;
  number: string;
  version?: Version;
}

/**
 * Which document the floating viewer shows, kept in the address as `?document=<id>&preview` on top
 * of that document's details link (`&preview=<number>` for an older version). Opening adds a
 * history step; switching the open viewer to another document or version replaces it. Esc,
 * the close button and the browser's Back all close it and leave `?document=<id>` of the document
 * it ended on, whose details panel the caller shows. `linked` is the document a preview link
 * opened the page on, shown at once, at the older version `linkedVersion` when the link names one
 * other than its current version. `showSaved` shows an edit of the viewed document (its new title,
 * say) in the viewer at once. `info` says whether the viewer's Info floats the details panel over
 * it; it starts off each time the viewer opens.
 */
export function useDocumentViewer(linked: Document | undefined, linkedVersion?: string) {
  const [viewing, setViewing] = useState(linked);
  const [older, setOlder] = useState<OlderVersion | undefined>(
    linked && linkedVersion !== undefined && linkedVersion !== String(linked.versionNumber)
      ? { documentId: linked.id, number: linkedVersion }
      : undefined,
  );
  // Whether this page added the viewer's history step, so closing should step Back over it.
  const stepped = useRef(false);
  // The document the viewer ends on, whose details link Back leaves in the address.
  const endsOn = useRef(linked?.id);
  const [info, setInfo] = useState(false);
  /**
   * Opens the viewer on `document` (at its `older` version, if given), adding a history step; while
   * it is open (stepping to another document, or a version picked from Info), it switches in place.
   */
  const openViewer = useCallback(
    (document: Document, older?: Version) => {
      setViewing(document);
      setOlder(older && { documentId: document.id, number: String(older.number), version: older });
      endsOn.current = document.id;
      if (viewing) {
        stepViewerAddress(window, document.id, older?.number);
        return;
      }
      setInfo(false);
      showPanelAddress(window, document.id);
      showViewerAddress(window, document.id, older?.number);
      stepped.current = true;
    },
    [viewing],
  );
  const closeViewer = useCallback(() => {
    if (stepped.current) {
      stepped.current = false;
      window.history.back();
    } else {
      if (viewing) showPanelAddress(window, viewing.id);
      endsOn.current = undefined;
    }
    setViewing(undefined);
    setInfo(false);
  }, [viewing]);
  // Back closes it, on the details link of the document it ended on (Back leaves the one it opened on).
  useEffect(() => {
    const followAddress = () => {
      if (showsPreview(window.location.href)) return;
      if (endsOn.current !== undefined) showPanelAddress(window, endsOn.current);
      endsOn.current = undefined;
      stepped.current = false;
      setViewing(undefined);
      setInfo(false);
    };
    window.addEventListener('popstate', followAddress);
    return () => {
      window.removeEventListener('popstate', followAddress);
    };
  }, []);
  const showSaved = useCallback((document: Document) => {
    setViewing((shown) => detailsAfterSave(shown, document));
  }, []);
  const toggleInfo = useCallback(() => {
    setInfo((shown) => !shown);
  }, []);
  const closeInfo = useCallback(() => {
    setInfo(false);
  }, []);
  return {
    viewing,
    // Only while it shows that version's own document.
    older: older?.documentId === viewing?.id ? older : undefined,
    openViewer,
    closeViewer,
    showSaved,
    info,
    toggleInfo,
    closeInfo,
  };
}
