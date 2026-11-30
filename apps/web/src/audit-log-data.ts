import { headers } from 'next/headers';
import { loadAllPages } from '@/all-pages';
import { type AsVisitor, visitorRequest } from '@/ask-as-visitor';
import { type AuditEntry, type AuditEntryPage, pluginDoer, pluginOfDoer } from '@/audit-entry';
import { type AuditFilter, auditListQuery } from '@/audit-log-filter';
import { timeZoneOf } from '@/time-zone';
import { createApiClient } from '@/lib/api/client';
import type { LoadRefusal } from '@/page-load';
import { settings } from '@/settings';
import { isUuid } from '@/uuid';

/** The entry an address opens, or `'unavailable'` when the api has none by that id. */
export type LinkedEntry = AuditEntry | 'unavailable';

/**
 * Who a `doer` filter names: a person, by their user id and current name, or a plugin, by
 * `plugin:<name>` and its display name.
 */
export interface FilteredDoer {
  id: string;
  name: string;
}

/**
 * What the Audit log page opens with: the newest entries matching its filters, the entry its
 * address opens, the entry that started those its `causedBy` filter lists, and the person its
 * `doer` filter names when no entry listed names them.
 */
interface AuditLogPageData {
  firstPage: AuditEntryPage;
  linked?: LinkedEntry;
  starter?: AuditEntry;
  doer?: FilteredDoer;
}

type Api = ReturnType<typeof createApiClient>;

/** The one entry `id`, through the single-entry endpoint; a malformed id never reaches the api. */
async function loadLinked(
  api: Api,
  asVisitor: AsVisitor,
  id: string,
): Promise<LinkedEntry | LoadRefusal> {
  if (!isUuid(id)) return 'unavailable';
  const { data, response } = await api.GET('/api/v1/audit-entries/{id}', {
    ...asVisitor,
    params: { path: { id } },
  });
  if (response.status === 401) return 'signed-out';
  if (response.status === 403) return 'not-allowed';
  if (response.status === 404) return 'unavailable';
  return data ?? 'failed';
}

/**
 * The person user `id` (a `doer` filter) is, by their current name, for its chip when no entry of
 * `firstPage` names them (a bookmark whose dates hold none of theirs, say): from the user list,
 * deactivated users too, as the Person menu offers them. None when the list doesn't know them or
 * can't be had.
 */
async function loadDoer(
  api: Api,
  asVisitor: AsVisitor,
  id: string,
  firstPage: AuditEntryPage,
): Promise<FilteredDoer | undefined> {
  const plugin = pluginOfDoer(id);
  if (plugin !== undefined) return loadPluginDoer(api, asVisitor, plugin, firstPage);
  if (!isUuid(id) || firstPage.items.some(({ doer }) => doer.userId === id && doer.name)) {
    return undefined;
  }
  const users = await loadAllPages(async (cursor) => {
    const { data, response } = await api.GET('/api/v1/users', {
      ...asVisitor,
      params: { query: { deactivated: 'include', cursor } },
    });
    return { status: response.status, page: data };
  });
  const user = Array.isArray(users) ? users.find((listed) => listed.id === id) : undefined;
  return user && { id, name: user.name };
}

/**
 * The plugin `name` (a `doer` filter) by its display name, for its chip when no entry of
 * `firstPage` names it: from the plugins list. None when the list doesn't know it (taken out of
 * the plugins folder) or can't be had (a role that may not manage plugins).
 */
async function loadPluginDoer(
  api: Api,
  asVisitor: AsVisitor,
  name: string,
  firstPage: AuditEntryPage,
): Promise<FilteredDoer | undefined> {
  if (firstPage.items.some(({ doer }) => doer.kind === 'plugin' && doer.pluginName === name)) {
    return undefined;
  }
  const { data } = await api.GET('/api/v1/plugins', asVisitor);
  const found = data?.plugins.find((listed) => listed.name === name);
  return found && { id: pluginDoer(name), name: found.displayName };
}

/**
 * Asks the api, on the private network and as the visitor, for the newest page of the audit log
 * matching `filter` (its days in the viewer's time zone, from its cookie) and, when the address
 * opens one (`linkedId`), that entry; with a `causedBy` filter, also the entry that started them,
 * which names its chip (`starter`, left out when it can't be had), and with a `doer` filter no
 * entry listed names, that person or plugin (`doer`, likewise). `'signed-out'` when the session ended
 * meanwhile, `'not-allowed'` when the visitor's role may not read the log, `'failed'` when the api
 * can't answer.
 */
export async function loadAuditLogPage(
  filter: AuditFilter,
  linkedId: string | undefined,
): Promise<AuditLogPageData | LoadRefusal> {
  const asVisitor = await visitorRequest();
  const timeZone = timeZoneOf((await headers()).get('cookie'));
  const api = createApiClient(settings().API_INTERNAL_URL);
  try {
    const [{ data, response }, linked, starter] = await Promise.all([
      api.GET('/api/v1/audit-entries', {
        ...asVisitor,
        params: { query: auditListQuery(filter, timeZone) },
      }),
      linkedId === undefined ? undefined : loadLinked(api, asVisitor, linkedId),
      filter.causedBy === undefined ? undefined : loadLinked(api, asVisitor, filter.causedBy),
    ]);
    if (response.status === 401 || linked === 'signed-out') return 'signed-out';
    if (response.status === 403 || linked === 'not-allowed') return 'not-allowed';
    if (!data || linked === 'failed') return 'failed';
    const doer =
      filter.doer === undefined ? undefined : await loadDoer(api, asVisitor, filter.doer, data);
    return {
      firstPage: data,
      ...(linked !== undefined && { linked }),
      ...(typeof starter === 'object' && { starter }),
      ...(doer && { doer }),
    };
  } catch {
    return 'failed';
  }
}
