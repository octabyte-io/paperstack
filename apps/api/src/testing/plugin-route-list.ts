import { noLevel, notAboutFolders, notAllowed, type RouteRow } from './hidden-walk.js';

/**
 * The plugin routes of `routeList`: only the Owner and Admins may call them, so Ali is refused;
 * but any role may run a plugin call or start a list action, whose document checks (a hidden
 * document, or one the person lacks the level on, answering as a missing one) need a running
 * plugin, so `plugins/plugin-calls.test.ts` and `plugins/plugin-list-actions.test.ts` walk them
 * themselves; the latter also walks a list action's run read, where anyone else's run answers as
 * a missing one.
 */
export const pluginRouteList: Record<string, RouteRow> = {
  'GET /api/v1/plugins': { levelNeeded: noLevel, hidden: [notAllowed] },
  // Owner and Admin only (system.view); it counts work, never naming a folder.
  'GET /api/v1/system/queues': { levelNeeded: noLevel, hidden: [notAllowed] },
  // Owner and Admin only (system.view), who see every document: the failed items name documents
  // whatever their folder.
  'GET /api/v1/system/queues/:queue/failed': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/system/queues/:queue/failed/:item/retry': {
    levelNeeded: noLevel,
    hidden: [notAllowed],
  },
  'POST /api/v1/system/queues/:queue/retry-failed': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugins/:name/install': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugins/:name/enable': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugins/:name/approve-scopes': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugins/:name/disable': { levelNeeded: noLevel, hidden: [notAllowed] },
  'DELETE /api/v1/plugins/:name': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name/data': { levelNeeded: noLevel, hidden: [notAllowed] },
  'DELETE /api/v1/plugins/:name/data': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name/settings': { levelNeeded: noLevel, hidden: [notAllowed] },
  'PATCH /api/v1/plugins/:name/settings': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name/runs': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugins/:name/commands/:command/run': {
    levelNeeded: noLevel,
    hidden: [notAllowed],
  },
  'POST /api/v1/plugins/:name/runs/:run/stop': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name/runs/:run': { levelNeeded: noLevel, hidden: [notAllowed] },
  'GET /api/v1/plugins/:name/runs/:run/failed-items/download': {
    levelNeeded: noLevel,
    hidden: [notAllowed],
  },
  'POST /api/v1/plugins/:name/runs/:run/retry': { levelNeeded: noLevel, hidden: [notAllowed] },
  'POST /api/v1/plugin-calls/:plugin/:call': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'POST /api/v1/plugin-list-actions/:plugin/:action': {
    levelNeeded: noLevel,
    hidden: [notAboutFolders],
  },
  'GET /api/v1/plugin-list-actions/:plugin/runs/:run': {
    levelNeeded: noLevel,
    hidden: [notAboutFolders],
  },
  'GET /api/v1/plugin-ui': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/plugins/:name/ui/:file': { levelNeeded: noLevel, hidden: [notAboutFolders] },
  'GET /api/v1/plugins/:name/ui/:fingerprint/frame': {
    levelNeeded: noLevel,
    hidden: [notAboutFolders],
  },
};
