import { cache } from 'react';
import { visitorRequest } from '@/ask-as-visitor';
import type { Document } from '@/document-list';
import { loadLinked } from '@/documents-page-data';
import { askForFolders } from '@/folders-data';
import type { Folder } from '@/folder-tree';
import { createApiClient } from '@/lib/api/client';
import { settings } from '@/settings';
import type { UploadLimits } from '@/upload-limits';

/** What the document page opens with: the document, every folder and the install's upload limits. */
export interface DocumentPageData {
  document: Document;
  folders: Folder[];
  limits: UploadLimits;
}

/**
 * Asks the api, on the private network and as the visitor, for what the document page of `id`
 * opens with: `'not-found'` for a document the visitor can't see, one in the trash, an unknown
 * one or an id that can't be a document (never sent); `'signed-out'` when the session ended
 * meanwhile; `'failed'` when the api can't answer. Asked once per request, however many parts of
 * the page (its title, its body) need it.
 */
export const loadDocumentPage = cache(async function loadDocumentPage(
  id: string,
): Promise<DocumentPageData | 'not-found' | 'signed-out' | 'failed'> {
  try {
    const asVisitor = await visitorRequest();
    const api = createApiClient(settings().API_INTERNAL_URL);
    const [document, folders, limits] = await Promise.all([
      loadLinked(api, asVisitor, id),
      askForFolders(),
      api.GET('/api/v1/uploads/limits', asVisitor),
    ]);
    if (document === 'signed-out') return 'signed-out';
    if ([folders, limits].some(({ response }) => response.status === 401)) return 'signed-out';
    if (document === 'unavailable') return 'not-found';
    if (document === 'failed' || !folders.data || !limits.data) return 'failed';
    return { document, folders: folders.data.items, limits: limits.data };
  } catch {
    return 'failed';
  }
});
