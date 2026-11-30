'use client';

import { useEffect, useState } from 'react';
import type { OlderVersion } from '@/components/documents/use-document-viewer';
import { findVersion, type Version } from '@/version-history';

/** An older version the viewer shows: still being looked up, found, not in the history, or failed. */
export type OlderVersionLookup =
  | { state: 'loading' }
  | { state: 'found'; version: Version }
  | { state: 'missing' }
  | { state: 'failed' };

/**
 * The version `older` names: at once when it is already known (opened from the Versions tab),
 * else looked up in its document's history (a link only names its number); none without `older`
 * (the viewer shows the current version). A new `attempt` looks it up again after a failure.
 */
export function useOlderVersion(
  older: OlderVersion | undefined,
  attempt: number,
): OlderVersionLookup | undefined {
  const documentId = older?.documentId;
  const number = older?.number;
  const version = older?.version;
  const key = `${String(documentId)}/${String(number)}/${String(attempt)}`;
  const [looked, setLooked] = useState<{ key: string; lookup: OlderVersionLookup }>();
  useEffect(() => {
    if (documentId === undefined || number === undefined || version) return;
    let current = true;
    void findVersion(documentId, number).then((found) => {
      if (!current) return;
      setLooked({
        key,
        lookup:
          found === undefined
            ? { state: 'failed' }
            : found === 'missing'
              ? { state: 'missing' }
              : { state: 'found', version: found },
      });
    });
    return () => {
      current = false;
    };
  }, [documentId, number, version, key]);
  if (!older) return undefined;
  if (version) return { state: 'found', version };
  return looked?.key === key ? looked.lookup : { state: 'loading' };
}
