'use client';

import { useCallback, useRef, useState } from 'react';
import { usePagedList } from '@/components/use-paged-list';
import { useThumbnailRecheck } from '@/components/documents/use-thumbnail-recheck';
import {
  type DocumentPage,
  type Document,
  withEdited,
  withRefreshed,
  withUploaded,
} from '@/document-list';
import { withPlaced } from '@/document-move';
import { withoutDocument, withRestored } from '@/document-trash';
import type { Place } from '@/folder-picker';
import { createApiClient } from '@/lib/api/client';
import { type DocumentFilter, documentsQuery } from '@/filter-address';
import { type BadIds, badIdsOf } from '@/filter-drop';
import { rateLimitedText } from '@/form-problem';
import { withoutUnmatched } from '@/tag-filter';
import { viewerTimeZone } from '@/time-zone';

/**
 * Loads the page after `cursor` (none: the first page) of the documents in the open folder `folderId` (none: at the top)
 * matching `filter`, in the viewer's time zone, through the shared browser-side client (an ended
 * session goes to sign-in). Ids the api says it has nothing for any more (deleted tags and fields,
 * removed options, unknown people) go to `dropMissing`, and there is no page. The flood limit's
 * refusal gives its wait instead of a page.
 */
async function loadPageAfter(
  folderId: string | undefined,
  filter: DocumentFilter,
  dropMissing: (bad: BadIds) => void,
  cursor: string | undefined,
): Promise<DocumentPage | string | undefined> {
  const query = {
    ...documentsQuery(folderId, filter, viewerTimeZone()),
    ...(cursor === undefined ? {} : { cursor }),
  };
  const { data, error, response } = await createApiClient().GET('/api/v1/documents', {
    params: { query },
  });
  const bad = badIdsOf(response.status, error);
  if (bad) dropMissing(bad);
  return data ?? rateLimitedText(error);
}

/**
 * The documents the page shows in the open folder `folderId` (none: at the top) matching the tags
 * and field conditions `filter` has chosen, starting from `firstPage`: "Show more" appends the next page
 * (with a failure flag to say so when it couldn't), an uploaded document is added on top, an
 * edited one replaces its row in place, and a document leaves when moved to the trash or to another
 * folder and returns to its old place when restored or moved back; rows that stopped matching the
 * filter leave when asked. While a row shown has its thumbnail being made, the page holding it is
 * loaded again now and then (see {@link useThumbnailRecheck}, whose window an upload or a new version
 * opens again) and its rows replaced in place.
 */
export function useDocumentPages(
  firstPage: DocumentPage,
  folderId: string | undefined,
  filter: {
    chosen: readonly { id: string }[];
    conditions: readonly { condition: DocumentFilter['conditions'][number] }[];
    dropMissing: (bad: BadIds) => void;
  },
) {
  const loadPage = (cursor: string | undefined) =>
    loadPageAfter(
      folderId,
      {
        tagIds: filter.chosen.map(({ id }) => id),
        conditions: filter.conditions.map(({ condition }) => condition),
      },
      filter.dropMissing,
      cursor,
    );
  // The cursor of the page each row came with on "Show more"; any other row is on the first page.
  const cursorOf = useRef(new Map<string, string>());
  const { list, setList, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(
    firstPage,
    (cursor) =>
      loadPage(cursor).then((page) => {
        if (typeof page === 'object')
          for (const { id } of page.items) cursorOf.current.set(id, cursor);
        return page;
      }),
  );
  // Loads the pages of `cursors` again and replaces their rows in place.
  const readPagesAgain = (cursors: ReadonlySet<string | undefined>) => {
    for (const cursor of cursors) {
      void loadPage(cursor)
        .catch(() => undefined)
        .then((page) => {
          if (typeof page === 'object') setList((shown) => withRefreshed(shown, page.items));
        });
    }
  };
  // Counts the uploads and new versions shown, each of which opens the re-check window again.
  const [freshVersions, setFreshVersions] = useState(0);
  useThumbnailRecheck(
    list.items.some(({ thumbnailPending }) => thumbnailPending),
    () => {
      const pages = new Set(
        list.items
          .filter(({ thumbnailPending }) => thumbnailPending)
          .map(({ id }) => cursorOf.current.get(id)),
      );
      readPagesAgain(pages);
    },
    freshVersions,
  );
  const leaveUnmatched = useCallback(
    (tagIds: readonly string[]) => {
      setList((shown) => withoutUnmatched(shown, tagIds));
    },
    [setList],
  );
  const added = useCallback(
    (document: Document) => {
      setList((shown) => withUploaded(shown, document));
      setFreshVersions((count) => count + 1);
    },
    [setList],
  );
  const removed = useCallback(
    (id: string) => {
      setList((shown) => withoutDocument(shown, id));
    },
    [setList],
  );

  return {
    list,
    loading,
    moreFailed,
    whyMoreFailed,
    showMore,
    /** Adds an uploaded document on top (stays the same function, for listeners). */
    added,
    /** Reads the rows of `ids` still on show again, by loading the pages they came with. */
    readAgain: (ids: readonly string[]) => {
      readPagesAgain(
        new Set(
          list.items.filter(({ id }) => ids.includes(id)).map(({ id }) => cursorOf.current.get(id)),
        ),
      );
    },
    /** Takes the rows that no longer have every tag of `tagIds` out of the list. */
    leaveUnmatched,
    /**
     * Replaces an edited document's row in place. When it comes with a new version (added or
     * restored), its thumbnail is being made, so the re-check window opens again.
     */
    edited: (document: Document) => {
      const shown = list.items.find(({ id }) => id === document.id);
      if (shown && shown.versionNumber !== document.versionNumber) {
        setFreshVersions((count) => count + 1);
      }
      setList((rows) => withEdited(rows, document));
    },
    /** Takes a document moved to the trash out of the list (stays the same function, for listeners). */
    removed,
    /** Places a document moved to another folder: it leaves, or returns to its place when it came `here`. */
    placed: (document: Document, here: Place) => {
      setList((shown) => withPlaced(shown, document, here));
    },
    /** Puts a restored document back in its old place. */
    restored: (document: Document) => {
      setList((shown) => withRestored(shown, document));
    },
  };
}
