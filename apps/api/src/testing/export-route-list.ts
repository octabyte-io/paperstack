import { hiddenFolders, noLevel, notAboutFolders, type RouteRow } from './hidden-walk.js';

/**
 * The export routes of `routeList`: starting one names a folder, which answers as a missing one
 * when it is hidden; an export is only ever its starter's, so the rest are not about folders.
 */
export const exportRouteList: Record<string, RouteRow> = {
  'POST /api/v1/exports': {
    // Any level will do: only what the person may download goes in, the rest is left out.
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({
          method: 'POST',
          path: '/api/v1/exports',
          body: { scope: 'folder', folderId: id, versions: 'all' },
        }),
        hidden: hiddenFolders,
        write: true,
      },
    ],
  },
  'POST /api/v1/exports/preview': {
    levelNeeded: noLevel,
    hidden: [
      {
        outcome: 'like missing',
        ask: (_, id) => ({
          method: 'POST',
          path: '/api/v1/exports/preview',
          body: { scope: 'folder', folderId: id },
        }),
        hidden: hiddenFolders,
      },
    ],
  },
  'POST /api/v1/exports/:id/cancel': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'DELETE /api/v1/exports/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/exports': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/exports/:id': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/exports/:id/download': { levelNeeded: noLevel, hidden: [notAboutFolders] },
};
