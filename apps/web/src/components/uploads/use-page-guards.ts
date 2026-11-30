'use client';

import { useCallback, useEffect, useRef } from 'react';
import { carriesFiles } from '@/file-drop';

/**
 * Attaches the browser's own "Leave site?" warning (its wording can't be changed) while `on`, and
 * detaches it otherwise, so closing or reloading the tab only asks while uploads run. Returns how
 * to detach it at once, before the page itself leaves (such as for sign-in), without waiting for
 * the next render.
 */
export function useLeaveWarning(on: boolean): () => void {
  const detach = useRef<() => void>(() => {});
  useEffect(() => {
    if (!on) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    detach.current = () => {
      window.removeEventListener('beforeunload', warn);
    };
    return detach.current;
  }, [on]);
  return useCallback(() => {
    detach.current();
  }, []);
}

/**
 * Cancels file drops that no drop area took (one calls `preventDefault` itself), so the browser
 * never opens a dropped file in place of PaperStack. Drags of text or links are left alone, so they
 * still drop into text fields.
 */
export function useIgnoreStrayDrops() {
  useEffect(() => {
    const ignore = (event: DragEvent) => {
      if (event.defaultPrevented || !carriesFiles(event.dataTransfer?.types ?? [])) return;
      event.preventDefault();
      if (event.type === 'dragover' && event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);
}
