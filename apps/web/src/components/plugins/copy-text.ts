'use client';

import { showToast } from '@paperstack/ui/components/toast';
import { copyToClipboard } from '@/clipboard';

/**
 * A plugin section's `copyText()` as our page runs it (ADR 0120), for a native section and for a
 * sandboxed one's `copy` message alike: puts exactly `text` on the clipboard and says "Copied",
 * or "Couldn’t copy" when the browser refuses. The section itself never gets the clipboard.
 */
export async function copySectionText(text: string): Promise<void> {
  if (await copyToClipboard(text)) showToast('Copied');
  else showToast('Couldn’t copy', { tone: 'error' });
}
