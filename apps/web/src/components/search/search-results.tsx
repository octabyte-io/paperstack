'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { useRouter } from 'next/navigation';
import { useMemo, useRef } from 'react';
import {
  DocumentPanels,
  type PanelLink,
  useDocumentPanels,
} from '@/components/documents/document-panels';
import { useDocumentMove } from '@/components/documents/use-document-move';
import { useTrashUndo } from '@/components/documents/use-trash-undo';
import { useVersionToast } from '@/components/documents/use-version-toast';
import { SearchResultBlock, type SearchResultItem } from '@/components/search/search-result';
import { NoResults } from '@/components/search/search-notes';
import { ShowMore } from '@/components/show-more';
import { usePagedList } from '@/components/use-paged-list';
import { documentPageAddress } from '@/document-link';
import type { Document } from '@/document-list';
import { withoutDocument } from '@/document-trash';
import { type Folder, folderPath, folderTree } from '@/folder-tree';
import { tooManySearchesText } from '@/form-problem';
import { type FolderLevel, reaches } from '@/levels';
import { createApiClient } from '@/lib/api/client';
import { isRateLimited } from '@/lib/api/rate-limited';
import type { ResultsPage } from '@/search-page-data';
import type { DocumentAccess } from '@/signed-in';
import type { UploadLimits } from '@/upload-limits';

/**
 * The results for the search words `words`, best first: each a block as a web search engine shows
 * it (see `SearchResultBlock`), saying where it sits (from `folders`, every folder of the
 * organization), and "Show more" while there are more; or a note with tips when nothing
 * matches. Clicking a result opens its floating details panel (`&document=<id>` in the address,
 * replaced in place); its eye icon, a double-click or the panel's Preview opens its file in the
 * viewer (`&preview`, or `&preview=<number>` for an older version), as on the Documents page. A
 * link to a result (`linked`) opens its panel at once, or a calm note when it isn't available. A
 * result's name links to its document page. The panel is the Documents page's, with "Move to
 * trash" for someone who may; a result moved to the trash leaves the results, and Undo puts it
 * back in its place. A new version uploaded within `limits` that the upload panel finishes shows
 * on its result, its toast's History opening the document page.
 */
export function SearchResults({
  words,
  timeZone,
  firstPage,
  folders,
  limits,
  topLevel,
  linked,
  linkedPreview,
  linkedVersion,
  ...access
}: {
  words: string;
  /** The time zone the first page was judged in (none: UTC); the next pages go on in it. */
  timeZone?: string | undefined;
  firstPage: ResultsPage;
  folders: Folder[];
  /** The install's upload limits, from `GET /api/v1/uploads/limits`, for new versions. */
  limits: UploadLimits;
  /** The signed-in person's level at the top, from `/me`, for where a result may be moved. */
  topLevel: FolderLevel;
} & DocumentAccess &
  PanelLink) {
  const { list, setList, loading, moreFailed, whyMoreFailed, showMore } = usePagedList(
    firstPage,
    async (cursor) => {
      const { data, error, response } = await createApiClient().GET('/api/v1/search', {
        params: {
          query: { q: words, cursor, ...(timeZone === undefined ? {} : { tz: timeZone }) },
        },
      });
      return isRateLimited(response.status, error)
        ? tooManySearchesText(response.headers.get('retry-after'))
        : data;
    },
  );
  const router = useRouter();
  const tree = useMemo(() => folderTree(folders), [folders]);
  const panels = useDocumentPanels({
    linked,
    linkedPreview,
    linkedVersion,
    items: list.items,
    more: list.nextCursor !== null,
    loading,
    showMore,
  });
  // A change made in the panel shows on its result at once; the result stays where it is, with
  // its quotes.
  const saved = (document: Document) => {
    setList((shown) => ({
      ...shown,
      items: shown.items.map((item) => (item.id === document.id ? { ...item, ...document } : item)),
    }));
    panels.showSaved(document);
  };
  const move = useDocumentMove({ tree, placed: saved, glow: () => undefined });
  const versions = useVersionToast({
    limits,
    saved,
    showHistory: (document) => {
      router.push(documentPageAddress(document.id));
    },
  });
  // Each result moved to the trash and where it sat, for Undo to put it back there with its quotes.
  const trashed = useRef(new Map<string, { at: number; result: SearchResultItem | undefined }>());
  const trash = useTrashUndo({
    closeDetails: panels.closeDetails,
    removed: (id) => {
      const at = list.items.findIndex((item) => item.id === id);
      trashed.current.set(id, { at, result: list.items[at] });
      setList((shown) => withoutDocument(shown, id));
    },
    restored: (document) => {
      const { at, result } = trashed.current.get(document.id) ?? {};
      setList((shown) => {
        const items = shown.items.filter((item) => item.id !== document.id);
        items.splice(at ?? items.length, 0, { ...result, ...document });
        return { ...shown, items };
      });
    },
  });
  return (
    <>
      {/* The panel and viewer float over the results (in a portal), wherever they are written. */}
      <DocumentPanels
        panels={panels}
        access={access}
        details={{
          tree,
          topLevel,
          onMove: move.move,
          onSaved: saved,
        }}
        onTrash={trash.trashOutcome}
      />
      {linked === 'unavailable' && (
        <div className="px-4 pt-4 sm:px-5">
          <Alert tone="info" title="This document isn't available. It may have been deleted." />
        </div>
      )}
      {list.items.length === 0 ? (
        <NoResults />
      ) : (
        <ul aria-label="Results" className="border-t border-line">
          {list.items.map((result) => (
            <SearchResultBlock
              key={result.id}
              result={result}
              words={words}
              place={folderPath(tree, result.folder)}
              open={panels.detailsOpen && result.id === panels.detailsOf?.id}
              onOpen={panels.openDetails}
              onPreview={panels.openViewer}
              canDownload={access.canDownload && reaches(result.level, 'download')}
            />
          ))}
        </ul>
      )}
      {list.nextCursor !== null && (
        <ShowMore
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? 'More results could not be loaded. Try again.'}
          onClick={showMore}
        />
      )}
      {trash.toast}
      {versions.toast}
      {move.toast}
    </>
  );
}
