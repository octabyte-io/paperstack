// The words OCR read, for the "OCR" section: read through the section's `api` prop (the person's
// own api-client, `documents.getText`, OCR's entry in `pluginTexts`), never through a plugin call,
// so long text has no 64 KB limit. They are read once on open (or for a new version) when the
// status says words are kept, and once each time the status turns Done, never on each check. While a read goes on again the
// loaded words stay until the next Done swaps them.
import type { SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { OcrStatus } from './use-ocr-status.js';

/** The words the section shows: none, the kept text, or why it couldn't be read. */
export type Words =
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'shown';
      readonly text: string;
      /** Whether the text was cut at PaperStack's most characters. */
      readonly cut: boolean;
      /** When the text was saved, as an ISO date and time. */
      readonly savedAt: string;
    };

const none: Words = { kind: 'none' };

/**
 * The words OCR (plugin `plugin`) kept for `document`'s current version, read through `api` as
 * the status `status` calls for (`undefined` while it loads); `reload` reads them again, for "Try again".
 */
export function usePluginText(
  api: SectionProps['api'],
  plugin: string,
  document: SectionProps['document'],
  status: OcrStatus | undefined,
): { words: Words; reload: () => void } {
  const [words, setWords] = useState<Words>(none);
  const seen = useRef<OcrStatus | undefined>(undefined);
  const reads = useRef(0);

  const read = useCallback(async () => {
    reads.current += 1;
    const mine = reads.current;
    let next: Words;
    try {
      const { pluginTexts } = await api.documents.getText({ path: { id: document.id } });
      const kept = pluginTexts.find((text) => text.plugin === plugin);
      next =
        kept === undefined || kept.text === ''
          ? none
          : { kind: 'shown', text: kept.text, cut: kept.cut, savedAt: kept.savedAt };
    } catch {
      next = { kind: 'failed' };
    }
    // Only the newest read counts, and none after the document changed.
    if (mine === reads.current) setWords(next);
  }, [api, plugin, document.id]);

  // Another document shows none of this one's words, nor any read still on its way.
  useEffect(() => {
    setWords(none);
    return () => {
      reads.current += 1;
    };
  }, [document.id]);

  useEffect(() => {
    // The status loads again (on open, or for a new document snapshot): its first answer opens.
    if (status === undefined) {
      seen.current = undefined;
      return;
    }
    const before = seen.current;
    seen.current = status;
    // A new version shows none of the last one's words.
    const opened = before === undefined || before.versionNumber !== status.versionNumber;
    const turnedDone = status.status === 'done' && before?.status !== 'done';
    if (!opened && !turnedDone) return;
    if (status.hasText) void read();
    else if (opened || status.status === 'done') {
      reads.current += 1;
      setWords(none);
    }
  }, [status, read]);

  return { words, reload: () => void read() };
}
