// The snapshot of the install `pnpm upgrade-check` (scripts/upgrade-check.ts) takes through the api as the
// Owner, before the switch and again after it; the two must match exactly. Each document with its title, tags,
// field values, folder, access and versions (the SHA-256 of each file as downloaded); the folder tree and each
// folder's access; how many audit entries the fill left and the newest one's id; each installed plugin, on or
// off, with the settings saved and which secrets are set; and how many records Auto-tag keeps, read with psql.
import { isDeepStrictEqual } from 'node:util';

import { everyItem } from './smoke-backup-view.ts';
import { downloadFile, expectEqual, get, step } from './smoke-http.ts';
import { type Install, releasePlugin } from './upgrade-check-stack.ts';

/** Someone named on a folder or a document, and their level there. */
interface NamedSeen {
  name: string;
  level: string;
}

/** A document as the snapshot keeps it. */
export interface DocumentSeen {
  id: string;
  title: string;
  /** Its tags' names, sorted. */
  tags: string[];
  /** Its folder's name, or null at the top. */
  folder: string | null;
  /** Each field value as the api answers it, by the field's name. */
  values: Record<string, unknown>;
  access: { limited: boolean; people: NamedSeen[] };
  /** Oldest first. */
  versions: { number: number; fileName: string; restoredFrom: number | null; sha256: string }[];
}

/** A folder as the snapshot keeps it: its name, its parent's name (null at the top) and its access. */
interface FolderSeen {
  name: string;
  parent: string | null;
  limited: boolean;
  people: NamedSeen[];
}

/** An installed plugin: on (`enabled`) or off, its settings saved (those not at their default), the secrets set. */
export interface PluginSeen {
  name: string;
  state: string;
  settings: Record<string, unknown>;
  secretsSet: string[];
}

/** What the api shows of the install. */
export interface Snapshot {
  documents: DocumentSeen[];
  folders: FolderSeen[];
  /** The audit log up to the fill's last entry: how many entries, and the newest one's id. */
  audit: { count: number; lastId: string };
  plugins: PluginSeen[];
  /** How many records Auto-tag keeps in its own table. */
  autoTagRecords: number;
}

/** JSON of `GET path` as `cookie`, which must answer 200. */
async function read<T>(path: string, cookie: string): Promise<T> {
  const answer = await get(path, cookie);
  expectEqual(answer.status, 200, `GET ${path} status`);
  return JSON.parse(answer.body) as T;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * The snapshot, as `cookie` (the Owner) sees it, of the audit log up to `auditUntil` (when the fill's last
 * entry happened: the snapshot's own sign-ins and whatever happens later are left out).
 */
export async function snapshotOf(
  install: Install,
  cookie: string,
  auditUntil: string,
): Promise<Snapshot> {
  const audit = await auditOf(cookie, auditUntil);
  return {
    documents: await documentsOf(cookie),
    folders: await foldersOf(cookie),
    audit: { count: audit.count, lastId: audit.lastId },
    plugins: await pluginsOf(cookie),
    autoTagRecords: autoTagRecords(install),
  };
}

/** Every document `cookie` sees, sorted by id. */
async function documentsOf(cookie: string): Promise<DocumentSeen[]> {
  const { items: fields } = await read<{ items: { id: string; name: string }[] }>(
    '/api/v1/fields',
    cookie,
  );
  const fieldNames = new Map(fields.map(({ id, name }) => [id, name]));
  const listed = (await everyItem('/api/v1/documents', cookie)) as { id: string }[];
  const documents: DocumentSeen[] = [];
  for (const { id } of listed) {
    const document = await read<{
      title: string;
      tags: { name: string }[];
      folder: { name: string } | null;
      values: { fieldId: string; value: unknown }[];
    }>(`/api/v1/documents/${id}`, cookie);
    const access = await read<{
      limited: boolean;
      people: { user: { name: string }; savedLevel: string }[];
    }>(`/api/v1/documents/${id}/access`, cookie);
    documents.push({
      id,
      title: document.title,
      tags: document.tags.map(({ name }) => name).sort(),
      folder: document.folder?.name ?? null,
      values: Object.fromEntries(
        document.values.map(({ fieldId, value }) => [fieldNames.get(fieldId) ?? fieldId, value]),
      ),
      access: {
        limited: access.limited,
        people: access.people
          .map(({ user, savedLevel }) => ({ name: user.name, level: savedLevel }))
          .sort(byName),
      },
      versions: await versionsOf(cookie, id, document.title),
    });
  }
  return documents.sort((a, b) => a.id.localeCompare(b.id));
}

/** Document `id`'s versions, oldest first, each with the SHA-256 of its file as downloaded. */
async function versionsOf(
  cookie: string,
  id: string,
  title: string,
): Promise<DocumentSeen['versions']> {
  const versions = (await everyItem(`/api/v1/documents/${id}/versions`, cookie)) as {
    number: number;
    fileName: string;
    restoredFrom: number | null;
  }[];
  const seen = [];
  for (const { number, fileName, restoredFrom } of versions.sort((a, b) => a.number - b.number)) {
    const download = await downloadFile(cookie, id, number);
    expectEqual(download.status, 200, `download of ${title} version ${String(number)} status`);
    seen.push({ number, fileName, restoredFrom, sha256: download.sha256 });
  }
  return seen;
}

/** Every folder `cookie` sees, with its parent and access, sorted by name. */
async function foldersOf(cookie: string): Promise<FolderSeen[]> {
  const { items } = await read<{
    items: { id: string; name: string; parentId: string | null; limited: boolean }[];
  }>('/api/v1/folders', cookie);
  const names = new Map(items.map(({ id, name }) => [id, name]));
  const folders: FolderSeen[] = [];
  for (const { id, name, parentId } of items) {
    const access = await read<{
      limited: boolean;
      people: { user: { name: string }; level: string }[];
    }>(`/api/v1/folders/${id}/access`, cookie);
    folders.push({
      name,
      parent: parentId === null ? null : (names.get(parentId) ?? parentId),
      limited: access.limited,
      people: access.people.map(({ user, level }) => ({ name: user.name, level })).sort(byName),
    });
  }
  return folders.sort(byName);
}

/** A plugin setting as `GET …/settings` answers it, the parts read here. */
interface SettingSeen {
  key: string;
  type: string;
  default?: unknown;
  value?: unknown;
  state?: string;
}

/** Every installed plugin, sorted by name: its state, the settings saved away from their default, the secrets set. */
async function pluginsOf(cookie: string): Promise<PluginSeen[]> {
  const { plugins } = await read<{
    plugins: { name: string; state: string; installed: unknown }[];
  }>('/api/v1/plugins', cookie);
  const seen: PluginSeen[] = [];
  for (const { name, state } of plugins.filter(({ installed }) => installed !== null)) {
    const { settings } = await read<{ settings: SettingSeen[] }>(
      `/api/v1/plugins/${name}/settings`,
      cookie,
    );
    const saved = settings.filter(
      ({ type, value, default: preset }) =>
        type !== 'secret' &&
        value !== null &&
        value !== undefined &&
        !isDeepStrictEqual(value, preset),
    );
    seen.push({
      name,
      state,
      settings: Object.fromEntries(saved.map(({ key, value }) => [key, value])),
      secretsSet: settings
        .filter(({ type, state: secret }) => type === 'secret' && secret === 'set')
        .map(({ key }) => key),
    });
  }
  return seen.sort(byName);
}

/**
 * The audit log as `cookie` reads it, up to `until` when given (else all of it): how many entries, the
 * newest one's id, and when it happened.
 */
export async function auditOf(
  cookie: string,
  until?: string,
): Promise<{ count: number; lastId: string; until: string }> {
  const entries = (
    (await everyItem('/api/v1/audit-entries', cookie)) as { id: string; happenedAt: string }[]
  )
    .filter(({ happenedAt }) => until === undefined || happenedAt <= until)
    .sort((a, b) => b.happenedAt.localeCompare(a.happenedAt) || b.id.localeCompare(a.id));
  const [newest] = entries;
  if (newest === undefined) throw new Error('The audit log is empty');
  return { count: entries.length, lastId: newest.id, until: newest.happenedAt };
}

/** How many records Auto-tag keeps in its own table, read in `install`'s database. */
export function autoTagRecords(install: Install): number {
  const schema = `plugin_${releasePlugin.replaceAll('-', '_')}`;
  const [count = ''] = install.databaseRows(`select count(*) from ${schema}.tagged_documents`);
  return Number(count);
}

/** A row of the System page's queues, the parts read here. */
interface QueueRow {
  queue?: string;
  name?: string;
  reachable?: boolean;
  waiting: number | null;
  running: number | null;
  failed?: number | null;
  endedWithFailures?: number;
}

/**
 * Waits until the install has nothing left to do, as the System page's queues show it to `cookie` (the Owner):
 * no thumbnail, file text or event delivery waiting, running or failed, and no plugin job either.
 */
export async function installIsSettled(cookie: string): Promise<void> {
  await step(
    'the System page shows every queue empty: thumbnails, file texts, events and plugin jobs all done',
    async () => {
      const { queues, plugins } = await read<{ queues: QueueRow[]; plugins: QueueRow[] }>(
        '/api/v1/system/queues',
        cookie,
      );
      const busy = [...queues, ...plugins].filter(
        (row) =>
          row.reachable === false ||
          (row.waiting ?? 0) > 0 ||
          (row.running ?? 0) > 0 ||
          (row.failed ?? 0) > 0 ||
          (row.endedWithFailures ?? 0) > 0,
      );
      expectEqual(busy, [], 'queues not done');
    },
    180,
  );
}
