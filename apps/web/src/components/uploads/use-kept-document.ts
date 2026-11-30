'use client';

import { useEffect, useState } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import type { Page } from '@/all-pages';
import type { DuplicateMatch } from '@/upload-answer';
import { loadVersions } from '@/version-history';

/** What the Review panel shows of a kept document beyond its match: where it sits, who and when. */
export interface KeptDocument {
  /** The folder it sits in (`null`: the top); not known for a document in the trash. */
  folder?: { name: string } | null;
  /** What `who` and `when` tell: when the matching version was saved, or it moved to the trash. */
  event: 'Uploaded' | 'Moved to the trash';
  who: components['schemas']['UserRef'];
  when: string;
}

/** How many pages to look through: of the trash (100 documents each), or of a document's history. */
const pagesToSearch = 5;

/**
 * The first item `isIt` picks on the pages `loadPage` answers (the first one without a cursor),
 * following each `nextCursor` for up to 5 pages; nothing when it isn't found there.
 */
async function findInPages<Item>(
  loadPage: (cursor?: string) => Promise<Page<Item> | undefined>,
  isIt: (item: Item) => boolean,
): Promise<Item | undefined> {
  let cursor: string | undefined;
  for (let page = 0; page < pagesToSearch; page += 1) {
    const answer = await loadPage(cursor);
    const item = answer?.items.find(isIt);
    if (item) return item;
    if (!answer?.nextCursor) return;
    cursor = answer.nextCursor;
  }
}

/**
 * Reads the kept document `match` names through the existing reads. For a document in use: the
 * one-document view for its folder, and its history for who saved the matching version and when
 * (an older version may have been saved by someone else, long after the document was uploaded).
 * For a trashed one: the Trash page's list, telling who moved it there and when, since the
 * one-document view and the history both treat a trashed document as not found, so neither its
 * folder nor the matching version can be read.
 */
async function readKept({
  documentId,
  versionNumber,
  inTrash,
}: Pick<DuplicateMatch, 'documentId' | 'versionNumber' | 'inTrash'>): Promise<
  KeptDocument | undefined
> {
  const api = createApiClient();
  if (inTrash) {
    const item = await findInPages(
      async (cursor) =>
        (
          await api.GET('/api/v1/trash', {
            params: { query: { limit: 100, ...(cursor !== undefined && { cursor }) } },
          })
        ).data,
      ({ id }) => id === documentId,
    );
    return item && { event: 'Moved to the trash', who: item.deletedBy, when: item.deletedAt };
  }
  const [{ data }, version] = await Promise.all([
    api.GET('/api/v1/documents/{id}', { params: { path: { id: documentId } } }),
    findInPages(
      async (cursor) => {
        const page = await loadVersions(documentId, cursor, api);
        return typeof page === 'object' ? page : undefined;
      },
      ({ number }) => number === versionNumber,
    ),
  ]);
  return (
    data &&
    version && {
      folder: data.folder,
      event: 'Uploaded',
      who: version.createdBy,
      when: version.createdAt,
    }
  );
}

/**
 * The kept document `match` names, read once per document and version; `undefined` while it
 * loads, or when it can't be read (the panel then shows what the match itself says).
 */
export function useKeptDocument(match: DuplicateMatch): KeptDocument | undefined {
  const [kept, setKept] = useState<{ key: string; document?: KeptDocument }>();
  const { documentId, versionNumber, inTrash } = match;
  const key = `${documentId} ${String(versionNumber)}`;
  useEffect(() => {
    let current = true;
    readKept({ documentId, versionNumber, inTrash })
      .then((document) => {
        if (current) setKept({ key, ...(document && { document }) });
      })
      .catch(() => {
        // Reading failed: the panel keeps showing what the match itself says.
      });
    return () => {
      current = false;
    };
  }, [key, documentId, versionNumber, inTrash]);
  return kept?.key === key ? kept.document : undefined;
}
