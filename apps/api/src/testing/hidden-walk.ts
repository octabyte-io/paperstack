import type { FolderLevel } from '../database/schema/index.js';
import type { HiddenWorld } from './hidden-world.js';
import { filePart, type Part } from './upload-harness.js';

// The parts of the hidden walk (folders/hidden-walk.test.ts): what each route's check says.

/** One request of the walk. */
export interface Call {
  method: string;
  path: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as `multipart/form-data`. */
  parts?: Part[];
}

/**
 * Who calls in the walk: Ali is outside HR and off Sara's limited documents, Sara on their lists,
 * Ada an Admin, and a plugin holding every scope, which sees what isn't limited.
 */
export type Who = 'ali' | 'sara' | 'admin' | 'plugin';

/**
 * Asking about something hidden answers as for an id that never existed, byte for byte. `ask`
 * aims the call at `target`: each of `hidden`'s ids, then an unknown id. A write also leaves the
 * database as it was. Sara and Ada succeed (Sara is refused like Ali when her role, a Member's
 * too, refuses it, or with `sara`'s status when given).
 */
export interface LikeMissing {
  outcome: 'like missing';
  ask: (world: HiddenWorld, target: string) => Call;
  hidden: (world: HiddenWorld) => string[];
  write?: true;
  sara?: number;
}

/**
 * A list or count that leaves HR out: Ali's answer names nothing of HR, and `shown` (what the
 * answer says, cut down to names and counts) is `ali` for him and `everyone` for Sara and Ada.
 */
export interface Trimmed {
  outcome: 'trimmed';
  ask: (world: HiddenWorld) => Call;
  shown: (body: never, world: HiddenWorld) => unknown;
  ali: (world: HiddenWorld) => unknown;
  everyone: (world: HiddenWorld) => unknown;
}

/** Nothing about folders or documents: the team, the account, the organization. */
export interface NotAboutFolders {
  outcome: 'not about folders';
}

/** Ali's role refuses it with `403 not_allowed` before any folder or document is looked at. */
export interface NotAllowed {
  outcome: 'not allowed';
}

/**
 * A read only a plugin of the walk reaches (Ali's role refuses it), such as the audit log: asking
 * about something hidden answers the plugin as for an id that never existed, byte for byte.
 */
export interface LikeMissingForPlugins {
  outcome: 'like missing for plugins';
  ask: (world: HiddenWorld, target: string) => Call;
  hidden: (world: HiddenWorld) => string[];
}

/**
 * A list only a plugin of the walk reaches (Ali's role refuses it) that leaves HR out: the
 * plugin's answer names nothing of HR, and `shown` (what it says, cut down to names) is `plugin`.
 */
export interface TrimmedForPlugins {
  outcome: 'trimmed for plugins';
  ask: (world: HiddenWorld) => Call;
  shown: (body: never, world: HiddenWorld) => unknown;
  plugin: (world: HiddenWorld) => unknown;
}

export type Check =
  LikeMissing | Trimmed | NotAboutFolders | NotAllowed | LikeMissingForPlugins | TrimmedForPlugins;

/** One folder a route checks a level in: the level needed and, in words, which folder. */
export interface LevelNeeded {
  level: FolderLevel;
  in: string;
}

/**
 * One route of the route list: the levels it needs (one row per folder it checks; a move one row
 * per end) and what it answers Ali about HR.
 */
export interface RouteRow {
  levelNeeded: LevelNeeded[];
  hidden: Check[];
}

/** A route needing `level` in the folder `where` names. */
export const needs = (level: FolderLevel, where: string): LevelNeeded => ({ level, in: where });

/** A route not about folders, needing no level. */
export const noLevel: LevelNeeded[] = [];

export const notAboutFolders: NotAboutFolders = { outcome: 'not about folders' };
export const notAllowed: NotAllowed = { outcome: 'not allowed' };

/**
 * The hidden documents in use, the hidden ones in the trash and the hidden folders. Sara's limited
 * documents come last, for an Admin to change; Sara changes HR's.
 */
export const hiddenDocuments = (world: HiddenWorld) => [
  world.hrDocument,
  world.offerDocument,
  world.salaryDocument,
];
export const hiddenTrashed = (world: HiddenWorld) => [
  world.trashedDocument,
  world.bonusDocument,
  world.salaryCopyDocument,
];
export const hiddenFolders = (world: HiddenWorld) => [world.hr, world.payroll];

/** A read of one document, aimed at the hidden ones: Sara reads her limited document. */
export const documentRead = (path: (id: string) => string): LikeMissing => ({
  outcome: 'like missing',
  ask: (_, id) => ({ method: 'GET', path: path(id) }),
  hidden: (world) => [world.salaryDocument, world.hrDocument, world.offerDocument],
});

/** A change to one document, aimed at the hidden one. */
export const documentWrite = (
  method: string,
  path: (world: HiddenWorld, id: string) => string,
  body?: (world: HiddenWorld, id: string) => Pick<Call, 'body' | 'parts'>,
  sara?: number,
): LikeMissing => ({
  outcome: 'like missing',
  ask: (world, id) => ({ method, path: path(world, id), ...body?.(world, id) }),
  hidden: hiddenDocuments,
  write: true,
  ...(sara === undefined ? {} : { sara }),
});

/**
 * A change to a document's access, aimed at the hidden ones, naming Sara: on HR's document, which
 * follows its folder, Sara's naming answers `sara` (when given).
 */
export const documentAccessWrite = (
  method: string,
  path: string,
  body?: unknown,
  sara?: number,
): LikeMissing =>
  documentWrite(
    method,
    (world, id) => `/api/v1/documents/${id}/access${path.replace(':userId', world.saraUserId)}`,
    () => ({ body }),
    sara,
  );

/** A change to a folder's access, aimed at HR. */
export const accessWrite = (method: string, path: string, body?: unknown): LikeMissing => ({
  outcome: 'like missing',
  ask: (world, id) => ({
    method,
    path: `/api/v1/folders/${id}/access${path.replace(':userId', world.saraUserId)}`,
    body,
  }),
  hidden: (world) => [world.hr],
  write: true,
});

/** A small text file to upload. */
export const newFile = () => ({ parts: [filePart('New.txt', 'hello', 'text/plain')] });

/** A list page's titles. */
export const titles = (body: { items: { title: string }[] }) =>
  body.items.map(({ title }) => title);

/** The ids the duplicate check names. */
export const duplicates = (body: { duplicateOf: { documentId: string }[] }) =>
  body.duplicateOf.map(({ documentId }) => documentId).sort();

/** The folders and documents an audit log page's entries are about, each once, sorted. */
const entrySubjects = (body: { items: { subject: { kind: string; id: string } }[] }) =>
  [
    ...new Set(
      body.items
        .filter(({ subject }) => subject.kind === 'document' || subject.kind === 'folder')
        .map(({ subject }) => subject.id),
    ),
  ].sort();

/** The audit log, which leaves out the plugin's entries about HR and Sara's limited documents. */
export const auditList: TrimmedForPlugins = {
  outcome: 'trimmed for plugins',
  ask: () => ({ method: 'GET', path: '/api/v1/audit-entries?limit=100' }),
  shown: entrySubjects,
  plugin: (world) =>
    [
      world.sales,
      world.contracts,
      world.topDocument,
      world.flyerDocument,
      world.salesDocument,
      world.leaseDocument,
    ].sort(),
};

/** One audit entry, aimed at the entries about HR and Sara's limited documents. */
export const auditEntry: LikeMissingForPlugins = {
  outcome: 'like missing for plugins',
  ask: (_, id) => ({ method: 'GET', path: `/api/v1/audit-entries/${id}` }),
  hidden: (world) => world.hiddenEntries,
};

/**
 * Handing in plugin text, only for plugin tokens (Ali gets `plugin_only` before anything is looked
 * at), so needing no level: aimed at the hidden documents in use and in the trash.
 */
export const pluginTextHandIn: RouteRow = {
  levelNeeded: noLevel,
  hidden: [
    {
      outcome: 'like missing for plugins',
      ask: (_, id) => ({
        method: 'PUT',
        path: `/api/v1/documents/${id}/versions/1/plugin-text`,
        body: { text: 'Salary' },
      }),
      hidden: (world) => [...hiddenDocuments(world), ...hiddenTrashed(world)],
    },
  ],
};
