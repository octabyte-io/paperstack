import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type FolderLevel, folderLevels } from '../database/schema/index.js';
import { AdminsAsMembers } from '../testing/admins-as-members.js';
import {
  addLevelAdmins,
  addLevelPeople,
  buildFinanceWorld,
  type FinanceWorld,
  type LevelPeople,
  nameAt,
} from '../testing/finance-world.js';
import { callApi, type RawAnswer } from '../testing/folder-access.js';
import { worldState } from '../testing/hidden-world.js';
import { routeList } from '../testing/route-list.js';
import { sample } from '../testing/samples.js';
import { filePart, multipart, type Part, startUploadHarness } from '../testing/upload-harness.js';

/** The levels enforced: every one, so the walk covers every route-list row needing a level. */
const enforced: readonly FolderLevel[] = folderLevels;

/**
 * The walk's world: Finance and Invoice, "Reports" inside Finance and "Archive", open, at the top,
 * "Contract" in Finance, limited, naming each Member and Admin at their level there, and Ali, a
 * Member named nowhere, by user id.
 */
interface WalkWorld extends FinanceWorld {
  reports: string;
  archive: string;
  contract: string;
  ali: string;
}

/** One call of the level walk, aimed at Finance or at what is in it. */
interface LevelCall {
  method: string;
  path: (world: WalkWorld) => string;
  /** Sent as JSON. */
  body?: (world: WalkWorld) => unknown;
  /** Sent as `multipart/form-data`. */
  parts?: () => Promise<Part[]>;
  /** A change: the world is built afresh before it. */
  write?: true;
  /** The status getting through answers; 200 when not given. */
  passes?: number;
  /** Who calls: the Admins named on Finance (treated as Members) for what only Admins may do. */
  as?: 'admins';
  /**
   * For a list filtered by level instead of refused: whether the answer `body` shows what needs
   * the level. Someone one level lower is answered `200` without it.
   */
  shows?: (body: never, world: WalkWorld) => boolean;
  /**
   * For a call on a document that a limited one hides below the level, as the trash does: someone
   * with View on the limited document is answered `404` like a missing one, not refused.
   */
  hidesLimited?: true;
}

const get = (path: LevelCall['path']): LevelCall => ({ method: 'GET', path });

/** A change of a folder, as `PATCH /api/v1/folders/:id`, of the folder `id` picks. */
const patch = (id: (world: WalkWorld) => string, body: LevelCall['body']): LevelCall => ({
  method: 'PATCH',
  path: (world) => `/api/v1/folders/${id(world)}`,
  body,
  write: true,
});

/** A change to what `path` names, with `body` sent as JSON when given, answering `passes`. */
const change = (
  method: string,
  path: LevelCall['path'],
  body?: LevelCall['body'],
  passes?: number,
): LevelCall => ({ method, path, body, write: true, passes });

/** A file to send as a new document or version. */
const aFile = async (): Promise<Part[]> => [filePart('Paid.png', await sample('png'), 'image/png')];

const inItsFolder = "in its document's folder (the Default level at the top)";

/** A call of one of Contract's access endpoints, at `path` under `/access` (`:userId` is Ali). */
const documentAccess = (method: string, path: string, body?: unknown): LevelCall => ({
  method,
  path: (world) =>
    `/api/v1/documents/${world.contract}/access${path.replace(':userId', world.ali)}`,
  ...(method === 'GET' ? {} : { body: () => body, write: true }),
});

/** A call of one of Finance's access endpoints, at `path` under `/access` (`:userId` is Ali). */
const access = (method: string, path: string, body?: unknown): LevelCall => ({
  method,
  path: (world) => `/api/v1/folders/${world.finance}/access${path.replace(':userId', world.ali)}`,
  ...(method === 'GET' ? {} : { body: () => body, write: true }),
});

/**
 * The call for each route-list row needing an enforced level, keyed `<route> | <level> in <where>`
 * as the route list writes the row.
 */
const levelWalk: Record<string, LevelCall> = {
  'GET /api/v1/folders/:id/access | manage in the folder': access('GET', ''),
  // Limiting Finance keeps every Member of the walk, who are all named on it.
  'PUT /api/v1/folders/:id/access/limited | manage in the folder': access('PUT', '/limited', {
    limited: true,
  }),
  'PUT /api/v1/folders/:id/access/people/:userId | manage in the folder': access(
    'PUT',
    '/people/:userId',
    { level: 'view' },
  ),
  'DELETE /api/v1/folders/:id/access/people/:userId | manage in the folder': access(
    'DELETE',
    '/people/:userId',
  ),
  'GET /api/v1/documents/:id/access | manage in the document (its folder while it follows it)':
    documentAccess('GET', ''),
  // Contract is limited already: limiting it again keeps it as it is.
  'PUT /api/v1/documents/:id/access/limited | manage in the document (its folder while it follows it)':
    documentAccess('PUT', '/limited', { limited: true }),
  'PUT /api/v1/documents/:id/access/people/:userId | manage in the document': documentAccess(
    'PUT',
    '/people/:userId',
    { level: 'view' },
  ),
  'DELETE /api/v1/documents/:id/access/people/:userId | manage in the document': documentAccess(
    'DELETE',
    '/people/:userId',
  ),
  'GET /api/v1/documents | view in the folder listed (lists are only filtered by sight)': get(
    (world) => `/api/v1/documents?folder=${world.finance}`,
  ),
  "GET /api/v1/search | view in each result's folder (filtered by sight only)": get(
    () => '/api/v1/search?q=invoice',
  ),
  "GET /api/v1/documents/:id | view in its document's folder (the Default level at the top)": get(
    (world) => `/api/v1/documents/${world.invoice}`,
  ),
  "GET /api/v1/documents/:id/download | download in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/download`),
  "GET /api/v1/documents/:id/preview | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/preview`),
  "GET /api/v1/documents/:id/text | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/text`),
  "GET /api/v1/documents/:id/versions | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/versions`),
  "GET /api/v1/documents/:id/versions/:number/download | download in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/versions/1/download`),
  "GET /api/v1/documents/:id/versions/:number/preview | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/versions/1/preview`),
  "GET /api/v1/documents/:id/versions/:number/text | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/versions/1/text`),
  "GET /api/v1/documents/:id/versions/:number/thumbnail | view in its document's folder (the Default level at the top)":
    get((world) => `/api/v1/documents/${world.invoice}/versions/1/thumbnail`),
  'GET /api/v1/folders | view in each folder (filtered by sight only)': get(
    () => '/api/v1/folders',
  ),
  'POST /api/v1/folders | edit in the folder it goes in (the Default level at the top)': {
    method: 'POST',
    path: () => '/api/v1/folders',
    body: (world) => ({ name: 'Budgets', parentId: world.finance }),
    write: true,
    passes: 201,
  },
  'PATCH /api/v1/folders/:id | edit in the folder it sits in, to rename it (the Default level at the top)':
    patch(
      (world) => world.reports,
      () => ({ name: 'Reports 2026' }),
    ),
  'PATCH /api/v1/folders/:id | delete in the folder, to move it': patch(
    (world) => world.finance,
    (world) => ({ parentId: world.archive }),
  ),
  'PATCH /api/v1/folders/:id | edit in the folder it moves into (the Default level at the top)':
    patch(
      (world) => world.archive,
      (world) => ({ parentId: world.finance }),
    ),
  'DELETE /api/v1/folders/:id | delete in the folder and every folder inside it': {
    method: 'DELETE',
    path: (world) => `/api/v1/folders/${world.finance}`,
    write: true,
    passes: 204,
    as: 'admins',
  },
  'POST /api/v1/documents | upload in the folder it goes in (the Default level at the top)': {
    method: 'POST',
    path: (world) => `/api/v1/documents?folder=${world.finance}`,
    parts: aFile,
    write: true,
    passes: 201,
  },
  [`PATCH /api/v1/documents/:id | edit ${inItsFolder}, to change its title, file name or description`]:
    change(
      'PATCH',
      (world) => `/api/v1/documents/${world.invoice}`,
      () => ({ title: 'Paid invoice' }),
    ),
  [`PATCH /api/v1/documents/:id | delete ${inItsFolder}, to move it out`]: change(
    'PATCH',
    (world) => `/api/v1/documents/${world.invoice}`,
    () => ({ folderId: null }),
  ),
  // "Receipt" moves from the top, where everyone holds the Default level, Delete.
  'PATCH /api/v1/documents/:id | upload in the folder it moves into (the Default level at the top)':
    change(
      'PATCH',
      (world) => `/api/v1/documents/${world.receipt}`,
      (world) => ({ folderId: world.finance }),
    ),
  [`DELETE /api/v1/documents/:id | delete ${inItsFolder}`]: change(
    'DELETE',
    (world) => `/api/v1/documents/${world.invoice}`,
    undefined,
    204,
  ),
  [`POST /api/v1/documents/:id/versions | edit ${inItsFolder}`]: {
    method: 'POST',
    path: (world) => `/api/v1/documents/${world.invoice}/versions`,
    parts: aFile,
    write: true,
    passes: 201,
  },
  [`POST /api/v1/documents/:id/versions/:number/restore | edit ${inItsFolder}`]: change(
    'POST',
    (world) => `/api/v1/documents/${world.invoice}/versions/1/restore`,
    undefined,
    201,
  ),
  [`PUT /api/v1/documents/:id/tags/:tagId | edit ${inItsFolder}`]: change(
    'PUT',
    (world) => `/api/v1/documents/${world.invoice}/tags/${world.tag}`,
  ),
  [`DELETE /api/v1/documents/:id/tags/:tagId | edit ${inItsFolder}`]: change(
    'DELETE',
    (world) => `/api/v1/documents/${world.invoice}/tags/${world.tag}`,
  ),
  // "Receipt" sits at the top, where everyone holds Delete: only "Invoice" is too low.
  "POST /api/v1/documents/tags | edit in every document's folder (all or nothing)": change(
    'POST',
    () => '/api/v1/documents/tags',
    (world) => ({ documentIds: [world.receipt, world.invoice], remove: [world.tag] }),
  ),
  [`PUT /api/v1/documents/:id/fields/:fieldId | edit ${inItsFolder}`]: change(
    'PUT',
    (world) => `/api/v1/documents/${world.invoice}/fields/${world.notes}`,
    () => ({ value: 'Paid in November' }),
  ),
  [`DELETE /api/v1/documents/:id/fields/:fieldId | edit ${inItsFolder}`]: change(
    'DELETE',
    (world) => `/api/v1/documents/${world.invoice}/fields/${world.notes}`,
  ),
  [`PUT /api/v1/documents/:id/fields/:fieldId/options/:optionId | edit ${inItsFolder}`]: change(
    'PUT',
    (world) => `/api/v1/documents/${world.invoice}/fields/${world.kind}/options/${world.option}`,
  ),
  [`DELETE /api/v1/documents/:id/fields/:fieldId/options/:optionId | edit ${inItsFolder}`]: change(
    'DELETE',
    (world) => `/api/v1/documents/${world.invoice}/fields/${world.kind}/options/${world.option}`,
  ),
  "GET /api/v1/trash | delete in each document's folder (the one list filtered by level)": {
    ...get(() => '/api/v1/trash'),
    shows: (body: { items: { id: string }[] }, world) =>
      body.items.some((item) => item.id === world.oldInvoice),
  },
  [`POST /api/v1/trash/:id/restore | delete ${inItsFolder}`]: {
    ...change('POST', (world) => `/api/v1/trash/${world.oldInvoice}/restore`, undefined, 204),
    hidesLimited: true,
  },
};

/** Every route-list row needing an enforced level, as `[key, level]`. */
const enforcedRows = Object.entries(routeList).flatMap(([route, { levelNeeded }]) =>
  levelNeeded
    .filter(({ level }) => enforced.includes(level))
    .map(({ level, in: where }): [string, FolderLevel] => [
      `${route} | ${level} in ${where}`,
      level,
    ]),
);

/**
 * The rows whose level is checked on a document (its own rule counting, once limited), above View:
 * what someone with View on a limited document is refused.
 */
const documentRows = enforcedRows.filter(
  ([key, level]) => level !== 'view' && /document|move it out/.test(key.split(' | ')[1] ?? ''),
);

/** The level just below `level`, if any. */
const below = (level: FolderLevel): FolderLevel | undefined =>
  folderLevels[folderLevels.indexOf(level) - 1];

// "Finance" is open and names a Member at each level, so their role never gets in the way; for
// what only the Owner and Admins may do, an Admin at each level, whose saved level counts.
describe('the level walk: every route needing a level, as Members named on Finance at each level', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: LevelPeople;
  let admins: LevelPeople['at'];
  let world: WalkWorld;
  /** Whether a change may have touched the world since it was built. */
  let changed = false;

  /** Builds the walk's world afresh, as the owner. */
  async function buildWorld(): Promise<WalkWorld> {
    const finance = await buildFinanceWorld(harness, people);
    const folder = async (name: string, parentId: string | null) => {
      const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
        name,
        parentId,
      });
      if (made.status !== 201) throw new Error(`Making ${name} answered ${String(made.status)}`);
      return (JSON.parse(made.text) as { id: string }).id;
    };
    for (const level of folderLevels) {
      await nameAt(harness, finance.finance, admins[level].membershipId, level);
    }
    const uploaded = await harness.upload(await aFile(), `?folder=${finance.finance}`);
    const contract = String(uploaded.body.id);
    await limitTo([contract], (level) => level);
    return {
      ...finance,
      reports: await folder('Reports', finance.finance),
      archive: await folder('Archive', null),
      contract,
      ali: people.ali.userId,
    };
  }

  /**
   * Limits the documents `ids`, naming each Member and Admin named on Finance at the level
   * `levelFor` gives for their level there, straight in the database.
   */
  async function limitTo(
    ids: readonly string[],
    levelFor: (level: FolderLevel) => FolderLevel,
  ): Promise<void> {
    await harness.sql('update documents set limited = true where id = any($1)', [ids]);
    for (const level of folderLevels) {
      for (const { membershipId } of [people.at[level], admins[level]]) {
        await harness.sql(
          `insert into document_people (document_id, membership_id, level)
           select id, $2, $3 from documents where id = any($1)
           on conflict (document_id, membership_id) do update set level = excluded.level`,
          [ids, membershipId, levelFor(level)],
        );
      }
    }
  }

  /** The cookie of whoever makes `call` at `level`. */
  const caller = (call: LevelCall, level: FolderLevel): string =>
    (call.as === 'admins' ? admins : people.at)[level].cookie;

  /** Builds the world afresh before a change, and after one for anything else. */
  async function ready(call: LevelCall): Promise<void> {
    if (call.write || changed) world = await buildWorld();
    changed = call.write === true;
  }

  /** Makes `call` as whoever makes it at `level`. */
  async function make(call: LevelCall, level: FolderLevel): Promise<RawAnswer> {
    const cookie = caller(call, level);
    if (call.parts === undefined) {
      return callApi(harness.url, cookie, call.method, call.path(world), call.body?.(world));
    }
    const { body, contentType } = multipart(await call.parts());
    const response = await fetch(`${harness.url}${call.path(world)}`, {
      method: call.method,
      headers: { cookie, 'content-type': contentType },
      body,
    });
    return { status: response.status, text: await response.text() };
  }

  /** Whether `call`'s list answer shows what needs the level; `undefined` for a refused route. */
  const shows = (call: LevelCall, answer: RawAnswer): boolean | undefined =>
    call.shows?.(JSON.parse(answer.text) as never, world);

  beforeAll(async () => {
    const sight = { made: undefined as AdminsAsMembers | undefined };
    harness = await startUploadHarness({
      makeSight: (url) => (sight.made = new AdminsAsMembers(url)),
    });
    if (!sight.made) throw new Error('The walk has no stand-in sight');
    people = await addLevelPeople(harness);
    admins = await addLevelAdmins(harness, sight.made);
    world = await buildWorld();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('walks every row of the route list needing a level enforced so far, and nothing else', () => {
    expect(Object.keys(levelWalk).sort()).toEqual(enforcedRows.map(([key]) => key).sort());
  });

  it.each(enforcedRows)('%s: someone named exactly that level gets through', async (key, level) => {
    const call = levelWalk[key];
    if (!call) throw new Error(`No call for ${key}`);
    await ready(call);
    const answer = await make(call, level);

    expect([key, answer.status]).toEqual([key, call.passes ?? 200]);
    expect(shows(call, answer)).not.toBe(false);
  });

  it.each(enforcedRows.filter(([, level]) => below(level) !== undefined))(
    '%s: someone named one level lower is refused with level_too_low, changing nothing',
    async (key, level) => {
      const call = levelWalk[key];
      const lower = below(level);
      if (!call || !lower) throw new Error(`No call for ${key}`);
      await ready(call);
      const before = await worldState(harness);
      const answer = await make(call, lower);

      if (call.shows) {
        expect([answer.status, shows(call, answer)]).toEqual([200, false]);
      } else {
        expect(answer.status).toBe(403);
        expect(JSON.parse(answer.text)).toEqual({
          type: 'about:blank',
          title: 'Forbidden',
          status: 403,
          code: 'level_too_low',
          detail: "Your level in this folder doesn't allow this.",
        });
      }
      expect(await worldState(harness)).toEqual(before);
    },
  );

  it.each(documentRows)(
    '%s: someone at that level in Finance but Can view on the limited document is refused (or, where it hides, answered like missing), changing nothing',
    async (key, level) => {
      const call = levelWalk[key];
      if (!call) throw new Error(`No call for ${key}`);
      world = await buildWorld();
      changed = true;
      const { invoice, oldInvoice, receipt, contract } = world;
      await limitTo([invoice, oldInvoice, receipt, contract], () => 'view');
      const before = await worldState(harness);
      const answer = await make(call, level);

      if (call.shows) {
        expect([answer.status, shows(call, answer)]).toEqual([200, false]);
      } else {
        expect([answer.status, JSON.parse(answer.text)]).toMatchObject(
          call.hidesLimited
            ? [404, { code: 'document_not_found' }]
            : [403, { code: 'level_too_low' }],
        );
      }
      expect(await worldState(harness)).toEqual(before);
    },
  );
});
