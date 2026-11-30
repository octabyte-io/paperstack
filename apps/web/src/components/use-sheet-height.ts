'use client';

import { type RefObject, useEffect } from 'react';

/**
 * Keeps the CSS variable `name` on the page set to `sheet`'s height while it shows, so what floats
 * near it can make room: the floating "+" above the bottom sheets on phones, the export tray above
 * the upload panel.
 */
export function useSheetHeight(
  sheet: RefObject<HTMLElement | null>,
  shown: boolean,
  name: `--${string}`,
) {
  useEffect(() => {
    const element = sheet.current;
    if (!shown || !element) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty(name, `${String(element.offsetHeight)}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(name);
    };
  }, [sheet, shown, name]);
}
