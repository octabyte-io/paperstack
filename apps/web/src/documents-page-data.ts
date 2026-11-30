import { headers } from 'next/headers';
import { cache } from 'react';
import { loadAllPages } from '@/all-pages';
import type { Document, DocumentPage } from '@/document-list';
import type { Field } from '@/field-list';
import { type DocumentFilter, type FieldCondition, documentsQuery } from '@/filter-address';
import {
  type DroppedPart,
  badIdsOf,
  withoutBadIds,
  withoutRefused,
  withoutUnfit,
} from '@/filter-drop';
import type { FolderAccess } from '@/folder-access';
import type { Folder } from '@/folder-tree';
import { askForFolders } from '@/folders-data';
import { type AsVisitor, visitorRequest } from '@/ask-as-visitor';
import { createApiClient } from '@/lib/api/client';
import { settings } from '@/settings';
import { loadEveryTag } from '@/tag-list';
import type { DocumentTag } from '@/tag-line';
import { timeZoneOf } from '@/time-zone';
import type { UploadLimits } from '@/upload-limits';
import type { ListedUser } from '@/user-list';
import { isUuid } from '@/uuid';
import { reaches } from '@/levels';

/**
 * What the Documents page opens with: every folder, the first page of the documents in the open
 * folder (or at the top) and the install's upload limits.
 */
export interface DocumentsPageData {
  folders: Folder[];
  /** How many documents sit at the top, in no folder. */
  topDocumentCount: number;
  firstPage: DocumentPage;
  limits: UploadLimits;
  /**
   * The document whose details panel a link opens, or `'unavailable'` when the api has no such
   * document for the visitor (trashed, erased, unknown or malformed id); none without a link.
   */
  linked?: Document | 'unavailable';
  /**
   * Who has access to the open folder, for its access strip: only for a limited folder, and none
   * when it couldn't be read (the page shows without the strip).
   */
  access?: FolderAccess | undefined;
  /**
   * The tags the list is filtered by, in the address's order; the field conditions it is filtered
   * by, and the organization's fields, to offer as you type and to name them; and the parts of
   * the address the api has nothing for any more (deleted tags and fields, removed options,
   * unknown users), dropped from the filter; and the organization's users, deactivated ones
   * too, to name those the conditions name (none when they name nobody but `me`, or when the
   * users can't be listed: the chips then say "a teammate").
   */
  filter: {
    tags: DocumentTag[];
    conditions: FieldCondition[];
    fields: Field[];
    users: ListedUser[];
    dropped: DroppedPart[];
  };
}

type Api = ReturnType<typeof createApiClient>;

/**
 * Asks the api for the one document a link names: the document, `'unavailable'` for a `404` or an
 * id that can't be a document (never sent), `'signed-out'` or `'failed'`.
 */
export async function loadLinked(
  api: Api,
  asVisitor: AsVisitor,
  id: string,
): Promise<Document | 'unavailable' | 'signed-out' | 'failed'> {
  if (!isUuid(id)) return 'unavailable';
  const { data, response } = await api.GET('/api/v1/documents/{id}', {
    ...asVisitor,
    params: { path: { id } },
  });
  if (response.status === 401) return 'signed-out';
  if (response.status === 404) return 'unavailable';
  return data ?? 'failed';
}

/**
 * Asks the api for the first page of the documents in `folderId` (none: at the top) matching
 * `filter`, in the viewer's time zone `timeZone` when known. Conditions that don't fit their
 * field's type in `fields` (the organization's field list, when it could be had) are left out
 * before asking. Parts of the filter naming what the api has no longer (deleted tags and fields,
 * removed options, unknown users), or conditions it still can't read, are dropped and the list
 * asked for again without them, until it loads; the answer says which filter was used and every
 * part dropped on the way.
 */
async function askForList(
  api: Api,
  asVisitor: AsVisitor,
  folderId: string | undefined,
  filter: DocumentFilter,
  timeZone: string | undefined,
  fields: readonly Field[] = [],
) {
  const fitting = withoutUnfit(filter, fields);
  const dropped: DroppedPart[] = [...fitting.dropped];
  let used = fitting.filter;
  for (;;) {
    const query = documentsQuery(folderId, used, timeZone);
    const answer = await api.GET('/api/v1/documents', { ...asVisitor, params: { query } });
    const { status } = answer.response;
    const bad = badIdsOf(status, answer.error);
    const next = bad
      ? withoutBadIds(used, bad)
      : withoutRefused(status, answer.error, used, fields);
    // Each round drops something or stops, so the asking ends.
    if (!next || next.dropped.length === 0) return { answer, used, dropped };
    used = next.filter;
    dropped.push(...next.dropped);
  }
}

/**
 * The chosen tags `tagIds` with their names and colors, in that order: from the rows of `firstPage`
 * (which carry every chosen tag), or else from the organization's tags. A tag found in neither (just
 * deleted) is left out; `'failed'` when the tags can't be loaded.
 */
async function chosenTags(
  api: Api,
  asVisitor: AsVisitor,
  tagIds: readonly string[],
  firstPage: DocumentPage,
): Promise<DocumentTag[] | 'failed'> {
  const onRows = firstPage.items.flatMap((document) => document.tags);
  const unnamed = tagIds.filter((id) => !onRows.some((tag) => tag.id === id));
  const all = unnamed.length === 0 ? [] : await loadEveryTag(api, asVisitor);
  if (typeof all === 'string') return 'failed';
  const known = new Map(
    [...onRows, ...all].map(({ id, name, color }) => [id, { id, name, color }] as const),
  );
  return tagIds.flatMap((id) => known.get(id) ?? []);
}

/**
 * The organization's fields: the filter field offers them as you type, and the chips name the
 * filter's conditions from them (without a condition, a list that couldn't be had leaves none
 * offered rather than failing the page).
 */
async function askForFields(api: Api, asVisitor: AsVisitor) {
  const { data, response } = await api.GET('/api/v1/fields', { ...asVisitor });
  return { status: response.status, fields: data?.items };
}

/**
 * The organization's users, deactivated ones too, to name the users `conditions` name on user
 * fields of `fields`; none when they name nobody but `me`, or when the users can't be listed.
 */
async function askForUsers(
  api: Api,
  asVisitor: AsVisitor,
  conditions: readonly FieldCondition[],
  fields: readonly Field[],
): Promise<ListedUser[] | 'signed-out'> {
  const userFieldIds = new Set(fields.filter(({ type }) => type === 'user').map(({ id }) => id));
  const namesSomeone = conditions.some(
    ({ fieldId, value }) =>
      userFieldIds.has(fieldId) && value?.split(',').some((user) => user !== 'me'),
  );
  if (!namesSomeone) return [];
  const users = await loadAllPages(async (cursor) => {
    const { data, response } = await api.GET('/api/v1/users', {
      ...asVisitor,
      params: { query: { deactivated: 'include', cursor } },
    });
    return { status: response.status, page: data };
  });
  if (users === 'signed-out') return users;
  return Array.isArray(users) ? users : [];
}

/**
 * Who has access to folder `folderId`, once the folder list says it is limited and the person
 * manages it; none for an open folder or one they don't manage (never asked), or when the api
 * doesn't answer it.
 */
async function askForAccess(
  api: Api,
  asVisitor: AsVisitor,
  folderId: string,
): Promise<FolderAccess | undefined> {
  try {
    const folders = await askForFolders();
    const manages = ({ id, limited, level }: Folder) =>
      id === folderId && limited && reaches(level, 'manage');
    if (!folders.data?.items.some(manages)) return undefined;
    const { data } = await api.GET('/api/v1/folders/{id}/access', {
      ...asVisitor,
      params: { path: { id: folderId } },
    });
    return data;
  } catch {
    return undefined;
  }
}

const loadOnce = cache(async function loadOnce(
  folderId: string | undefined,
  linkedId: string | undefined,
  filterKey: string,
): Promise<DocumentsPageData | 'folder-not-found' | 'signed-out' | 'failed'> {
  if (folderId !== undefined && !isUuid(folderId)) return 'folder-not-found';
  const [incoming, asVisitor] = await Promise.all([headers(), visitorRequest()]);
  const api = createApiClient(settings().API_INTERNAL_URL);
  try {
    const filter = JSON.parse(filterKey) as DocumentFilter;
    const timeZone = timeZoneOf(incoming.get('cookie'));
    const asked = askForFields(api, asVisitor);
    // With conditions, the field list comes first, to leave out those that don't fit their field.
    const listed =
      filter.conditions.length === 0
        ? askForList(api, asVisitor, folderId, filter, timeZone)
        : asked.then(({ fields }) =>
            askForList(api, asVisitor, folderId, filter, timeZone, fields),
          );
    const [folders, { answer: list, used, dropped }, limits, linked, fields, access] =
      await Promise.all([
        askForFolders(),
        listed,
        api.GET('/api/v1/uploads/limits', asVisitor),
        linkedId === undefined ? undefined : loadLinked(api, asVisitor, linkedId),
        asked,
        folderId === undefined ? undefined : askForAccess(api, asVisitor, folderId),
      ]);
    if ([folders, list, limits].some(({ response }) => response.status === 401))
      return 'signed-out';
    if (fields.status === 401) return 'signed-out';
    if (linked === 'signed-out') return 'signed-out';
    if (list.response.status === 404) return 'folder-not-found';
    // Without a condition to name, a field list that couldn't be had only leaves fields unoffered.
    const fieldList = fields.fields ?? (used.conditions.length === 0 ? [] : undefined);
    if (!folders.data || !list.data || !limits.data || !fieldList || linked === 'failed')
      return 'failed';
    if (folderId !== undefined && !folders.data.items.some(({ id }) => id === folderId))
      return 'folder-not-found';
    const [tags, users] = await Promise.all([
      chosenTags(api, asVisitor, used.tagIds, list.data),
      askForUsers(api, asVisitor, used.conditions, fieldList),
    ]);
    if (users === 'signed-out') return 'signed-out';
    if (tags === 'failed') return 'failed';
    return {
      folders: folders.data.items,
      topDocumentCount: folders.data.topDocumentCount,
      firstPage: list.data,
      limits: limits.data,
      linked,
      access,
      filter: { tags, conditions: used.conditions, fields: fieldList, users, dropped },
    };
  } catch {
    return 'failed';
  }
});

/**
 * Asks the api, on the private network and as the visitor, for what the Documents page opens with:
 * at the top for no `folderId`, else in that folder, filtered by `filter` (in the time zone the
 * visitor's cookie holds); and for the document `linkedId` when the address links to one. `'folder-not-found'` for a folder id the api
 * has no folder for (or one that can't be a folder id, never sent); `'signed-out'` when the session
 * ended meanwhile; `'failed'` when the api can't answer. Asked once per request, however many parts
 * of the page need it.
 */
export function loadDocumentsPage(
  folderId: string | undefined,
  linkedId: string | undefined,
  filter: DocumentFilter = { tagIds: [], conditions: [] },
): Promise<DocumentsPageData | 'folder-not-found' | 'signed-out' | 'failed'> {
  // Asked by a plain string, which the per-request cache can tell is the same.
  return loadOnce(folderId, linkedId, JSON.stringify(filter));
}
