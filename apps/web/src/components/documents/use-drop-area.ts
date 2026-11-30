'use client';

import { useEffect, useRef, useState } from 'react';
import { carriesFiles, type Drop, droppedFiles } from '@/file-drop';

/**
 * The whole window as a drop area for files, while `onDrop` is given (someone who may upload):
 * whether files are being dragged over it now, and each drop's files and folder count handed to
 * `onDrop`. A drag of plain text or a link is left alone. Moving over rows and buttons doesn't
 * flicker: a count of the elements entered says when the drag has really left. A file dropped
 * anywhere is taken, so the browser never opens it in place of the page.
 */
export function useDropArea(onDrop: ((drop: Drop) => void) | undefined): boolean {
  const [dragging, setDragging] = useState(false);
  const entered = useRef(0);
  useEffect(() => {
    if (!onDrop) return;
    const withFiles = (event: DragEvent) => carriesFiles(event.dataTransfer?.types ?? []);
    const enter = (event: DragEvent) => {
      if (!withFiles(event)) return;
      entered.current += 1;
      setDragging(true);
    };
    const over = (event: DragEvent) => {
      if (!withFiles(event)) return;
      event.preventDefault(); // Says the drop is welcome here.
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const leave = (event: DragEvent) => {
      if (!withFiles(event)) return;
      entered.current = Math.max(0, entered.current - 1);
      if (entered.current === 0) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!withFiles(event)) return;
      entered.current = 0;
      setDragging(false);
      // A drop area in front of the page (the "Upload new version" pop-up's) took it already.
      if (event.defaultPrevented) return;
      event.preventDefault();
      // The items can only be read during the drop event itself.
      onDrop(droppedFiles(event.dataTransfer?.items ?? []));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [onDrop]);
  return dragging && onDrop !== undefined;
}
