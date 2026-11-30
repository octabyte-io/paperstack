'use client';

import { useEffect, useState } from 'react';
import { copyToClipboard } from '@/clipboard';

/** How long a copy button shows its tick after copying. */
const copiedForMs = 2000;

/**
 * A copy button's state: `copy(text)` puts `text` on the clipboard, and `copied` stays true for two
 * seconds after the browser let it, so the button can show a tick.
 */
export function useCopied() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => {
      setCopied(false);
    }, copiedForMs);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);
  return {
    copied,
    copy: (text: string) => {
      void copyToClipboard(text).then(setCopied);
    },
  };
}
