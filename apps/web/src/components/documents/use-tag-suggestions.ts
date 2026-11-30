'use client';

import { useEffect, useRef, useState } from 'react';
import { findMatchingTags } from '@/document-tags';
import type { DocumentTag } from '@/tag-line';

/** How long typing rests before the tag list is asked, in milliseconds. */
const searchAfterMs = 150;

/**
 * The tags the tag list suggests for `typed` while the field is `open`, less those `chosen`, why
 * none when asking failed, and whether the answer is for what is typed now.
 */
export function useTagSuggestions(typed: string, open: boolean, chosen: readonly DocumentTag[]) {
  const [found, setFound] = useState<{ typed: string; tags: DocumentTag[]; problem?: string }>();
  const chosenNow = useRef(chosen);
  useEffect(() => {
    chosenNow.current = chosen;
  }, [chosen]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = setTimeout(() => {
      void findMatchingTags(typed, chosenNow.current).then((answer) => {
        if (!current) return;
        setFound(
          answer.kind === 'found'
            ? { typed, tags: answer.tags }
            : { typed, tags: [], problem: answer.message },
        );
      });
    }, searchAfterMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed, open, chosen]);
  // A tag chosen since the list answered leaves it at once.
  const tags = (found?.tags ?? []).filter((tag) => !chosen.some((on) => on.id === tag.id));
  return { tags, problem: found?.problem, answered: found?.typed === typed };
}
