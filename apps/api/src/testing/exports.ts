import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import yauzl from 'yauzl';
import type { WatchedStorage } from './watched-storage.js';

// Starting, following and downloading exports over HTTP, and reading a ZIP back, for the export
// tests (exports/*.test.ts).

/** Who calls: a session cookie, or an access or plugin token's `Authorization` header. */
export type Caller = Readonly<Record<string, string>>;

/** A cookie as the headers of a call. */
export const asCookie = (cookie: string): Caller => ({ cookie });

/** An export as the api answers it. */
export interface ExportAnswer {
  id: string;
  state: string;
  documentCount: number;
  leftOutCount: number;
  documentsDone: number;
  fileName: string | null;
  sizeBytes: number | null;
  problem: string | null;
  asOf: string | null;
  createdAt: string;
  readyAt: string | null;
}

/** Calls the exports api at `url` as `caller` and answers the status and the JSON body. */
async function call(
  url: string,
  caller: Caller,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${url}/api/v1/exports${path}`, {
    method,
    headers: { ...caller, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
  };
}

/** Starts an export as `caller`, with `input` as the start's body. */
export const startExport = (url: string, caller: Caller, input: Record<string, unknown>) =>
  call(url, caller, 'POST', '', input);

/** Starts an export of folder `folderId` with every version, as `caller`. */
export const startFolderExport = (url: string, caller: Caller, folderId: string) =>
  startExport(url, caller, { scope: 'folder', folderId, versions: 'all' });

/** Asks what an export of `input` (its scope, no version choice) would hold, as `caller`. */
export const previewExport = (url: string, caller: Caller, input: Record<string, unknown>) =>
  call(url, caller, 'POST', '/preview', input);

/** Cancels export `id` as `caller`. */
export const cancelExport = (url: string, caller: Caller, id: string) =>
  call(url, caller, 'POST', `/${id}/cancel`);

/** Deletes export `id` as `caller`. */
export const deleteExport = (url: string, caller: Caller, id: string) =>
  call(url, caller, 'DELETE', `/${id}`);

/**
 * Starts an export with `start` (answering its id), holds it running just before its ZIP starts
 * streaming into the worker's `storage`, cancels it as `caller` meanwhile, lets it go on, and
 * waits until the worker gives it up (deletes its ZIP's key). Answers the export's id, the
 * cancel's answer and how many bytes of the ZIP were sent to storage before it stopped.
 */
export async function cancelWhileBuilding(
  url: string,
  caller: Caller,
  storage: WatchedStorage,
  start: () => Promise<string>,
) {
  const { id, stopped, bytesSent } = await stopWhileBuilding(storage, start, (id) =>
    cancelExport(url, caller, id),
  );
  return { id, cancelled: stopped, bytesSent };
}

/**
 * Starts an export with `start` (answering its id), holds it running just before its ZIP starts
 * streaming into the worker's `storage`, runs `stop` meanwhile, lets it go on, and waits until the
 * worker gives it up (deletes its ZIP's key). Answers the export's id, what `stop` answered and
 * how many bytes of the ZIP were sent to storage before it stopped.
 */
export async function stopWhileBuilding<T>(
  storage: WatchedStorage,
  start: () => Promise<string>,
  stop: (id: string) => Promise<T>,
) {
  let zipKey = '';
  const reached = Promise.withResolvers<string>();
  const held = Promise.withResolvers<undefined>();
  storage.beforeUpload = async (key) => {
    if (!key.startsWith('exports/')) return;
    reached.resolve(key);
    await held.promise;
  };
  const givenUp = Promise.withResolvers<undefined>();
  storage.afterDelete = (key) => {
    if (key === zipKey) givenUp.resolve(undefined);
    return Promise.resolve();
  };
  const id = await start();
  zipKey = await reached.promise;
  const stopped = await stop(id);
  held.resolve(undefined);
  await givenUp.promise;
  storage.unwatch();
  return { id, stopped, bytesSent: storage.bytesSent.get(zipKey) ?? 0 };
}

/** Waits for export `id` started by `caller`, downloads it and answers its entries and the export. */
export async function builtZip(url: string, caller: Caller, id: string) {
  const built = await waitForExport(url, caller, id);
  const download = await downloadExport(url, caller, id);
  return { built, entries: await readZip(Buffer.from(await download.arrayBuffer())) };
}

/** Reads export `id` as `caller`. */
export const getExport = (url: string, caller: Caller, id: string) =>
  call(url, caller, 'GET', `/${id}`);

/** Lists `caller`'s exports. */
export const listExports = (url: string, caller: Caller) => call(url, caller, 'GET', '');

/**
 * Waits (up to about `seconds`, 30 unless given) until export `id` is no longer waiting or
 * running, and answers it.
 */
export async function waitForExport(
  url: string,
  caller: Caller,
  id: string,
  seconds = 30,
): Promise<ExportAnswer> {
  for (let tries = 0; tries < seconds * 10; tries++) {
    const { status, body } = await getExport(url, caller, id);
    if (status !== 200) throw new Error(`Reading export ${id} answered ${String(status)}`);
    const answer = body as unknown as ExportAnswer;
    if (answer.state !== 'waiting' && answer.state !== 'running') return answer;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Export ${id} was not built within ${String(seconds)} seconds.`);
}

/** Downloads export `id` as `caller`. */
export const downloadExport = (url: string, caller: Caller, id: string) =>
  fetch(`${url}/api/v1/exports/${id}/download`, { headers: caller });

/** One entry of a ZIP read back: its path and, for a file, its bytes (none for a folder). */
export interface ReadEntry {
  path: string;
  bytes: Buffer;
}

/** Every entry of the ZIP `zip`, in the order its central directory lists them, read with yauzl. */
export async function readZip(zip: Buffer): Promise<ReadEntry[]> {
  const file = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true, strictFileNames: true }, (error, opened) => {
      if (error) reject(error);
      else resolve(opened);
    });
  });
  const entries: ReadEntry[] = [];
  await new Promise<void>((resolve, reject) => {
    file.on('error', reject);
    file.on('end', () => {
      resolve();
    });
    file.on('entry', (entry: yauzl.Entry) => {
      file.openReadStream(entry, (error, stream) => {
        if (error) {
          reject(error);
          return;
        }
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('error', reject);
        stream.on('end', () => {
          entries.push({ path: entry.fileName, bytes: Buffer.concat(chunks) });
          file.readEntry();
        });
      });
    });
    file.readEntry();
  });
  return entries;
}

/**
 * Whether the ZIP `zip` (with no comment) uses ZIP64 anywhere: a ZIP64 end of central directory
 * (its locator sits right before the plain end record), or a ZIP64 extra field on any entry.
 */
export function usesZip64(zip: Buffer): boolean {
  const end = zip.length - 22;
  if (zip.readUInt32LE(end) !== 0x06054b50) throw new Error('No plain ZIP end record at the end.');
  if (end >= 20 && zip.readUInt32LE(end - 20) === 0x07064b50) return true;
  let at = zip.readUInt32LE(end + 16);
  while (zip.readUInt32LE(at) === 0x02014b50) {
    let extra = at + 46 + zip.readUInt16LE(at + 28);
    const extraEnd = extra + zip.readUInt16LE(at + 30);
    for (; extra < extraEnd; extra += 4 + zip.readUInt16LE(extra + 2)) {
      if (zip.readUInt16LE(extra) === 0x0001) return true;
    }
    at = extraEnd + zip.readUInt16LE(at + 32);
  }
  return false;
}

/** The SHA-256 of `bytes`, as storage keeps it. */
export const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The parts of a test api an export is put on. */
interface OnApi {
  storageFolder: string;
  owner: { organizationId: string; membershipId: string; userId: string };
  sql: (statement: string, values?: unknown[]) => Promise<Record<string, unknown>[]>;
}

/** Who started an export put straight into the database: a member of the owner's organization. */
interface Starter {
  membershipId: string;
  userId: string;
}

/**
 * Puts a waiting export of an empty selection straight into the database, started by `starter`
 * (the owner unless given), and answers its id. No job is queued for it.
 */
export async function addWaitingExport(
  on: OnApi,
  { membershipId, userId }: Starter = on.owner,
): Promise<string> {
  const [row] = await on.sql(
    `insert into exports (organization_id, membership_id, started_by, origin, scope, document_ids,
                          scope_name, versions)
     values ($1, $2, $3, 'web', 'selection', '{}', 'Selection', 'all')
     returning id::text`,
    [on.owner.organizationId, membershipId, userId],
  );
  return String(row?.id);
}

/**
 * Puts a ready export started by `starter` (the owner unless given) straight into the database,
 * its ZIP (`zip`, a few bytes unless given) in local storage, and answers its id.
 */
export async function addReadyExport(
  on: OnApi,
  { zip = Buffer.from('PK not really'), starter }: { zip?: Buffer; starter?: Starter } = {},
): Promise<string> {
  const id = await addWaitingExport(on, starter);
  const key = `exports/${on.owner.organizationId}/${id}`;
  await on.sql(
    `update exports set state = 'ready', file_name = 'PaperStack export - Selection - 2026-11-04.zip',
                        storage_key = $2, size_bytes = $3, ready_at = now(),
                        keep_until = now() + interval '7 days', finished_at = now()
     where id = $1`,
    [id, key, zip.length],
  );
  await mkdir(`${on.storageFolder}/exports/${on.owner.organizationId}`, { recursive: true });
  await writeFile(`${on.storageFolder}/${key}`, zip);
  return id;
}
