import {
  accessWrite,
  documentAccessWrite,
  documentRead,
  documentWrite,
  auditEntry,
  auditList,
  duplicates,
  hiddenDocuments,
  hiddenFolders,
  hiddenTrashed,
  needs,
  newFile,
  noLevel,
  notAboutFolders,
  notAllowed,
  pluginTextHandIn,
  type RouteRow,
  titles,
} from './hidden-walk.js';
import { exportRouteList } from './export-route-list.js';
import { pluginRouteList } from './plugin-route-list.js';

// The one list of signed-in routes, read by the hidden walk (folders/hidden-walk.test.ts) and the
// level walk (folders/level-walk.test.ts): a route missing from it fails both.

/** Where a document's route usually needs its level. */
const inItsFolder = "its document's folder (the Default level at the top)";

/**
 * Every signed-in route of the api, written by hand: the level it needs, one row per folder it
 * checks (a move one row per end; none for a route not about folders), and what it answers Ali
 * about HR, hidden from him (see `Check`).
 */
export const routeList: Record<string, RouteRow> = {
  'GET /api/v1/me': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/session': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/sessions': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/sessions': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/sessions/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/me/email-verification': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'PUT /api/v1/me/password': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/access-tokens': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/access-tokens': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'PATCH /api/v1/access-tokens/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/access-tokens/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/organization/access-tokens': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/organization/access-tokens': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/organization/access-tokens/:id': {
    levelNeeded: noLevel,
    hidden: [notAboutFolders],
  },
  'GET /api/v1/documents': {
    levelNeeded: [needs('view', 'the folder listed (lists are only filtered by sight)')],
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/documents' }),
        shown: titles,
        ali: () => ['Lease', 'Sales', 'Top'],
        everyone: () => ['Salary agreement', 'Lease', 'Offer', 'Contract', 'Sales', 'Top'],
      },
      {
        outcome: 'trimmed',
        ask: (world) => ({ method: 'GET', path: `/api/v1/documents?folder=${world.contracts}` }),
        shown: titles,
        ali: () => ['Lease'],
        everyone: () => ['Salary agreement', 'Lease'],
      },
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'GET', path: `/api/v1/documents?folder=${id}` }),
        hidden: hiddenFolders,
      },
    ],
  },
  'GET /api/v1/search': {
    levelNeeded: [needs('view', "each result's folder (filtered by sight only)")],
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/search?q=salary' }),
        shown: (body: { items: { title: string }[] }) => titles(body).sort(),
        ali: () => ['Sales'],
        everyone: () => ['Contract', 'Offer', 'Salary agreement', 'Sales'],
      },
    ],
  },
  'POST /api/v1/documents': {
    levelNeeded: [needs('upload', 'the folder it goes in (the Default level at the top)')],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'POST', path: `/api/v1/documents?folder=${id}`, ...newFile() }),
        hidden: hiddenFolders,
        write: true,
      },
    ],
  },
  'GET /api/v1/documents/:id': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}`)],
  },
  'PATCH /api/v1/documents/:id': {
    levelNeeded: [
      needs('edit', `${inItsFolder}, to change its title, file name or description`),
      needs('delete', `${inItsFolder}, to move it out`),
      needs('upload', 'the folder it moves into (the Default level at the top)'),
    ],
    hidden: [
      documentWrite(
        'PATCH',
        (_, id) => `/api/v1/documents/${id}`,
        () => ({
          body: { title: 'Leaked' },
        }),
      ),
      // Moving it out of HR lets more people see it: a Member may not.
      documentWrite(
        'PATCH',
        (_, id) => `/api/v1/documents/${id}`,
        () => ({ body: { folderId: null } }),
        403,
      ),
      {
        outcome: 'like missing',
        ask: (world, id) => ({
          method: 'PATCH',
          path: `/api/v1/documents/${world.salesDocument}`,
          body: { folderId: id },
        }),
        hidden: hiddenFolders,
        write: true,
      },
    ],
  },
  'DELETE /api/v1/documents/:id': {
    levelNeeded: [needs('delete', inItsFolder)],
    hidden: [documentWrite('DELETE', (_, id) => `/api/v1/documents/${id}`)],
  },
  'GET /api/v1/documents/:id/access': {
    levelNeeded: [needs('manage', 'the document (its folder while it follows it)')],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/access`)],
  },
  'PUT /api/v1/documents/:id/access/limited': {
    levelNeeded: [needs('manage', 'the document (its folder while it follows it)')],
    hidden: [documentAccessWrite('PUT', '/limited', { limited: true })],
  },
  // HR's documents follow their folder: naming someone there is refused.
  'PUT /api/v1/documents/:id/access/people/:userId': {
    levelNeeded: [needs('manage', 'the document')],
    hidden: [documentAccessWrite('PUT', '/people/:userId', { level: 'view' }, 409)],
  },
  'DELETE /api/v1/documents/:id/access/people/:userId': {
    levelNeeded: [needs('manage', 'the document')],
    hidden: [documentAccessWrite('DELETE', '/people/:userId', undefined, 409)],
  },
  'GET /api/v1/documents/:id/download': {
    levelNeeded: [needs('download', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/download`)],
  },
  'GET /api/v1/documents/:id/preview': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/preview`)],
  },
  'GET /api/v1/documents/:id/text': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/text`)],
  },
  'POST /api/v1/documents/:id/versions': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [documentWrite('POST', (_, id) => `/api/v1/documents/${id}/versions`, newFile)],
  },
  'GET /api/v1/documents/:id/versions': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/versions`)],
  },
  'GET /api/v1/documents/:id/versions/:number/download': {
    levelNeeded: [needs('download', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/versions/1/download`)],
  },
  'GET /api/v1/documents/:id/versions/:number/preview': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/versions/1/preview`)],
  },
  'GET /api/v1/documents/:id/versions/:number/text': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/versions/1/text`)],
  },
  'GET /api/v1/documents/:id/versions/:number/thumbnail': {
    levelNeeded: [needs('view', inItsFolder)],
    hidden: [documentRead((id) => `/api/v1/documents/${id}/versions/1/thumbnail`)],
  },
  'POST /api/v1/documents/:id/versions/:number/restore': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [documentWrite('POST', (_, id) => `/api/v1/documents/${id}/versions/1/restore`)],
  },
  'PUT /api/v1/documents/:id/versions/:number/plugin-text': pluginTextHandIn,
  'PUT /api/v1/documents/:id/tags/:tagId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [documentWrite('PUT', (world, id) => `/api/v1/documents/${id}/tags/${world.tag}`)],
  },
  'DELETE /api/v1/documents/:id/tags/:tagId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [documentWrite('DELETE', (world, id) => `/api/v1/documents/${id}/tags/${world.tag}`)],
  },
  'POST /api/v1/documents/tags': {
    levelNeeded: [needs('edit', "every document's folder (all or nothing)")],
    hidden: [
      documentWrite(
        'POST',
        () => '/api/v1/documents/tags',
        (world, id) => ({ body: { documentIds: [id], remove: [world.tag] } }),
      ),
    ],
  },
  'PUT /api/v1/documents/:id/fields/:fieldId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [
      documentWrite(
        'PUT',
        (world, id) => `/api/v1/documents/${id}/fields/${world.notes}`,
        () => ({ body: { value: 'Leaked' } }),
      ),
    ],
  },
  'DELETE /api/v1/documents/:id/fields/:fieldId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [
      documentWrite('DELETE', (world, id) => `/api/v1/documents/${id}/fields/${world.owner}`),
    ],
  },
  'PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [
      documentWrite(
        'PUT',
        (world, id) => `/api/v1/documents/${id}/fields/${world.kind}/options/${world.option}`,
      ),
    ],
  },
  'DELETE /api/v1/documents/:id/fields/:fieldId/options/:optionId': {
    levelNeeded: [needs('edit', inItsFolder)],
    hidden: [
      documentWrite(
        'DELETE',
        (world, id) => `/api/v1/documents/${id}/fields/${world.kind}/options/${world.option}`,
      ),
    ],
  },
  'GET /api/v1/trash': {
    levelNeeded: [needs('delete', "each document's folder (the one list filtered by level)")],
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/trash' }),
        shown: titles,
        ali: () => ['Flyer'],
        everyone: () => ['Salary copy', 'Bonus', 'Payslip', 'Flyer'],
      },
    ],
  },
  'POST /api/v1/trash/:id/restore': {
    levelNeeded: [needs('delete', inItsFolder)],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'POST', path: `/api/v1/trash/${id}/restore` }),
        hidden: hiddenTrashed,
        write: true,
      },
    ],
  },
  'DELETE /api/v1/trash/:id': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'DELETE', path: `/api/v1/trash/${id}` }),
        hidden: hiddenTrashed,
        write: true,
      },
    ],
  },
  'DELETE /api/v1/trash': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/folders': {
    levelNeeded: [needs('view', 'each folder (filtered by sight only)')],
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/folders' }),
        shown: (body: {
          items: { name: string; documentCount: number }[];
          topDocumentCount: number;
        }) => ({
          folders: body.items.map(({ name, documentCount }) => [name, documentCount]),
          top: body.topDocumentCount,
        }),
        // Contracts holds one document fewer for Ali: Sara's limited one.
        ali: () => ({
          folders: [
            ['Contracts', 1],
            ['Sales', 1],
          ],
          top: 1,
        }),
        everyone: () => ({
          folders: [
            ['Contracts', 2],
            ['HR', 1],
            ['Payroll', 1],
            ['Sales', 1],
          ],
          top: 1,
        }),
      },
    ],
  },
  'POST /api/v1/folders': {
    levelNeeded: [needs('edit', 'the folder it goes in (the Default level at the top)')],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({
          method: 'POST',
          path: '/api/v1/folders',
          body: { name: 'In', parentId: id },
        }),
        hidden: hiddenFolders,
        write: true,
      },
    ],
  },
  'PATCH /api/v1/folders/:id': {
    levelNeeded: [
      needs('edit', 'the folder it sits in, to rename it (the Default level at the top)'),
      needs('delete', 'the folder, to move it'),
      needs('edit', 'the folder it moves into (the Default level at the top)'),
    ],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({
          method: 'PATCH',
          path: `/api/v1/folders/${id}`,
          body: { name: 'Leaked' },
        }),
        hidden: hiddenFolders,
        write: true,
      },
      {
        outcome: 'like missing',
        ask: (world, id) => ({
          method: 'PATCH',
          path: `/api/v1/folders/${world.sales}`,
          body: { parentId: id },
        }),
        hidden: hiddenFolders,
        write: true,
      },
      // Moving Payroll out of HR lets more people see it: a Member may not.
      {
        outcome: 'like missing',
        ask: (_, id) => ({
          method: 'PATCH',
          path: `/api/v1/folders/${id}`,
          body: { parentId: null },
        }),
        hidden: (world) => [world.payroll],
        write: true,
        sara: 403,
      },
    ],
  },
  'DELETE /api/v1/folders/:id': {
    levelNeeded: [needs('delete', 'the folder and every folder inside it')],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'DELETE', path: `/api/v1/folders/${id}` }),
        hidden: hiddenFolders,
        write: true,
      },
    ],
  },
  'GET /api/v1/folders/:id/access': {
    levelNeeded: [needs('manage', 'the folder')],
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({ method: 'GET', path: `/api/v1/folders/${id}/access` }),
        hidden: hiddenFolders,
      },
    ],
  },
  'PUT /api/v1/folders/:id/access/limited': {
    levelNeeded: [needs('manage', 'the folder')],
    hidden: [accessWrite('PUT', '/limited', { limited: true })],
  },
  'PUT /api/v1/folders/:id/access/people/:userId': {
    levelNeeded: [needs('manage', 'the folder')],
    hidden: [accessWrite('PUT', '/people/:userId', { level: 'delete' })],
  },
  'DELETE /api/v1/folders/:id/access/people/:userId': {
    levelNeeded: [needs('manage', 'the folder')],
    hidden: [accessWrite('DELETE', '/people/:userId')],
  },
  'GET /api/v1/tags': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/tags' }),
        shown: (body: { items: { name: string; documentCount: number }[] }) =>
          body.items.map(({ name, documentCount }) => [name, documentCount]),
        ali: () => [['Salary', 1]],
        everyone: () => [['Salary', 4]],
      },
    ],
  },
  // The refusal of a twin name carries the existing tag, counted as the caller sees it.
  'POST /api/v1/tags': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'POST', path: '/api/v1/tags', body: { name: 'salary' } }),
        shown: (body: { tag: { name: string; documentCount: number } }) => [
          body.tag.name,
          body.tag.documentCount,
        ],
        ali: () => ['Salary', 1],
        everyone: () => ['Salary', 4],
      },
    ],
  },
  'PATCH /api/v1/tags/:id': { levelNeeded: noLevel, hidden: [notAllowed] },
  'DELETE /api/v1/tags/:id': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/fields': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'trimmed',
        ask: () => ({ method: 'GET', path: '/api/v1/fields' }),
        shown: (body: {
          items: { name: string; documentCount: number; options?: { documentCount: number }[] }[];
        }) =>
          body.items.map(({ name, documentCount, options }) => [
            name,
            documentCount,
            ...(options ?? []).map((option) => option.documentCount),
          ]),
        ali: () => [
          ['Notes', 1],
          ['Owner', 1],
          ['Kind', 1, 1],
        ],
        everyone: () => [
          ['Notes', 4],
          ['Owner', 4],
          ['Kind', 4, 4],
        ],
      },
    ],
  },
  'POST /api/v1/fields': { levelNeeded: noLevel, hidden: [notAllowed] },
  'PATCH /api/v1/fields/:id': { levelNeeded: noLevel, hidden: [notAllowed] },
  'DELETE /api/v1/fields/:id': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/fields/:id/options': { levelNeeded: noLevel, hidden: [notAllowed] },
  'PATCH /api/v1/fields/:id/options/:optionId': { levelNeeded: noLevel, hidden: [notAllowed] },
  'DELETE /api/v1/fields/:id/options/:optionId': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/uploads/limits': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/uploads/duplicates': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'trimmed',
        ask: (world) => ({
          method: 'GET',
          path: `/api/v1/uploads/duplicates?sha256=${world.sha256}`,
        }),
        shown: duplicates,
        ali: (world) => [world.salesDocument, world.topDocument, world.leaseDocument].sort(),
        everyone: (world) =>
          [
            ...hiddenDocuments(world),
            ...hiddenTrashed(world),
            world.salesDocument,
            world.topDocument,
            world.leaseDocument,
          ].sort(),
      },
    ],
  },
  'GET /api/v1/users': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/memberships': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'PATCH /api/v1/memberships/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/memberships/:id/deactivate': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/memberships/:id/reactivate': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/invites': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/invites': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/invites/:id/link': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/invites/:id/resend': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/invites/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/email': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/email/test': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/organization': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'PATCH /api/v1/organization': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'PUT /api/v1/organization/logo': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/organization/logo': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/organization/logo/:logoId': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/audit-entries': { levelNeeded: noLevel, hidden: [notAllowed, auditList] },
  'GET /api/v1/audit-entries/:id': { levelNeeded: noLevel, hidden: [notAllowed, auditEntry] },
  ...exportRouteList,
  ...pluginRouteList,
};
