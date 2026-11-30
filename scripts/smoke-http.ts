// HTTP helpers for `pnpm smoke` (scripts/smoke.ts): requests through the smoke stack's web port, the way
// a browser or a self-hoster's script would, the retrying `step` that prints each check, reading the
// smoke Mailpit over its API, and making a Viewer through an invite link.
import { createHash, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { realProgram } from '@paperstack/config/test-files';

export const webPort = process.env['WEB_PORT'] ?? '3999';
export const webUrl = `http://127.0.0.1:${webPort}`;
/** Where compose.smoke.yaml publishes the smoke Mailpit's API (127.0.0.1 only). */
export const mailpitUrl = 'http://127.0.0.1:8999';

export interface Answer {
  status: number;
  body: string;
  /** Path of the `Location` header, or undefined when there is none. */
  redirectsTo: string | undefined;
}

export async function get(path: string, cookie?: string): Promise<Answer> {
  return request(path, cookie === undefined ? {} : { headers: { cookie } });
}

/** How long a request may take before it fails, unless it says otherwise. */
const requestTimeoutMs = 5000;

/** A POST of JSON `body`, given `timeoutMs` when it may take longer than 5 seconds. */
export async function post(
  path: string,
  body: unknown,
  cookie?: string,
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<Answer> {
  return sendJson('POST', path, body, cookie, timeoutMs);
}

export async function patch(path: string, body: unknown, cookie?: string): Promise<Answer> {
  return sendJson('PATCH', path, body, cookie);
}

/** A PUT, with no body (such as adding a tag to a document) or a JSON `body` (such as a value). */
export async function put(path: string, cookie: string, body?: unknown): Promise<Answer> {
  return body === undefined
    ? request(path, { method: 'PUT', headers: { cookie } })
    : sendJson('PUT', path, body, cookie);
}

/** A DELETE with no body, such as moving a document to the trash. */
export async function remove(path: string, cookie: string): Promise<Answer> {
  return request(path, { method: 'DELETE', headers: { cookie } });
}

function sendJson(
  method: string,
  path: string,
  body: unknown,
  cookie?: string,
  timeoutMs?: number,
): Promise<Answer> {
  return request(
    path,
    {
      method,
      headers: { 'content-type': 'application/json', ...(cookie === undefined ? {} : { cookie }) },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}

async function request(
  path: string,
  init: RequestInit,
  timeoutMs = requestTimeoutMs,
): Promise<Answer> {
  const response = await fetch(webUrl + path, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const location = response.headers.get('location');
  return {
    status: response.status,
    body: await response.text(),
    redirectsTo: location === null ? undefined : new URL(location, webUrl).pathname,
  };
}

/** The status page answers with every row Up, the API's with version `version`. */
export async function statusIsAllUp(version: string): Promise<void> {
  const page = await get('/status');
  expectEqual(page.status, 200, 'GET /status status');
  expectEqual(
    statusRows(page.body),
    {
      Web: 'Up',
      API: `Up Version ${version}`,
      Database: 'Up',
      Storage: 'Up',
      'Queue server': 'Up',
    },
    'status rows',
  );
}

/** The status page's rows as `{ Web: 'Up', API: 'Up Version 1.2.3', ..., 'Queue server': 'Up' }`. */
function statusRows(html: string): Record<string, string> {
  const rows: Record<string, string> = {};
  for (const [, row = ''] of html.matchAll(/<li[^>]*data-check[^>]*>(.*?)<\/li>/gs)) {
    const [name = '', ...rest] = row
      .replace(/<!-- -->/g, '')
      .split(/<[^>]+>/)
      .map((text) => text.trim())
      .filter(Boolean);
    rows[name] = rest.join(' ');
  }
  return rows;
}

/**
 * Signs in through the web port, with `headers` added, and returns the session cookie as a
 * `Cookie` header value.
 */
export async function signIn(
  email: string,
  password: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await fetch(`${webUrl}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(5000),
  });
  expectEqual(response.status, 200, 'POST /api/v1/session status');
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

interface ListedDocument {
  id: string;
  folder: { id: string; name: string } | null;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/** A document already keeping the same bytes, as the upload reply and the duplicate check name it. */
export interface DuplicateMatch {
  documentId: string;
  title: string;
  versionNumber: number;
  isCurrentVersion: boolean;
  inTrash: boolean;
}

/**
 * Uploads `bytes` as `name` through the web port, the way the Documents page does, into the folder
 * `folderId` (the top when left out), with `headers` added.
 */
export async function uploadFile(
  cookie: string,
  name: string,
  bytes: Buffer,
  folderId?: string,
  headers: Record<string, string> = {},
): Promise<{
  status: number;
  document: ListedDocument;
  code?: string;
  duplicateOf?: DuplicateMatch[];
}> {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), name);
  const into = folderId === undefined ? '' : `?folder=${folderId}`;
  const response = await fetch(`${webUrl}/api/v1/documents${into}`, {
    method: 'POST',
    headers: { cookie, ...headers },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await response.json()) as ListedDocument & {
    code?: string;
    duplicateOf?: DuplicateMatch[];
  };
  return {
    status: response.status,
    document: body,
    code: body.code,
    duplicateOf: body.duplicateOf,
  };
}

/**
 * The first page of the documents list (newest first), read through the web port: every document,
 * or with `folder` those directly in one folder (`top` for those in no folder).
 */
export async function listDocuments(cookie: string, folder?: string): Promise<ListedDocument[]> {
  const where = folder === undefined ? '' : `?folder=${folder}`;
  const response = await fetch(`${webUrl}/api/v1/documents${where}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  expectEqual(response.status, 200, 'GET /api/v1/documents status');
  return ((await response.json()) as { items: ListedDocument[] }).items;
}

/**
 * Checks that the limits endpoint gives the default size limit and the 20 default allowed types,
 * and that a program renamed `invoice.pdf` is refused with 415 and nothing is added to the list.
 */
export async function checksAllowedTypes(cookie: string): Promise<void> {
  const answer = await get('/api/v1/uploads/limits', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/uploads/limits status');
  const limits = JSON.parse(answer.body) as {
    maxSizeBytes?: unknown;
    allowedTypes?: { mimeType: string; extensions: string[] }[];
  };
  expectEqual(limits.maxSizeBytes, 100 * 1024 * 1024, 'maxSizeBytes');
  expectEqual(limits.allowedTypes?.length, 20, 'how many types are allowed');
  expectEqual(
    limits.allowedTypes?.[1],
    { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
    'the second allowed type',
  );
  const listedBefore = (await listDocuments(cookie)).map(({ id }) => id);
  const program = realProgram(4096);
  const refused = await uploadFile(cookie, 'invoice.pdf', program);
  expectEqual(
    { status: refused.status, code: refused.code },
    { status: 415, code: 'file_type_not_allowed' },
    'POST /api/v1/documents answer',
  );
  expectEqual(
    (await listDocuments(cookie)).map(({ id }) => id),
    listedBefore,
    'listed documents',
  );
}

interface Download {
  status: number;
  /** SHA-256 of the body, hex. */
  sha256: string;
  contentLength: string | null;
  contentDisposition: string | null;
}

/** Downloads a document through the web port: its current version, or version `number`. */
export async function downloadFile(
  cookie: string,
  documentId: string,
  number?: number,
): Promise<Download> {
  const version = number === undefined ? '' : `/versions/${String(number)}`;
  const response = await fetch(`${webUrl}/api/v1/documents/${documentId}${version}/download`, {
    headers: { cookie },
    signal: AbortSignal.timeout(60_000),
  });
  return {
    status: response.status,
    sha256: sha256(Buffer.from(await response.arrayBuffer())),
    contentLength: response.headers.get('content-length'),
    contentDisposition: response.headers.get('content-disposition'),
  };
}

/** The headers {@link sentFile} keeps: a saved file's type, size and name, and the safety and cache ones. */
const sentHeaders = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-security-policy',
  'x-content-type-options',
  'cache-control',
];

/**
 * Fetches a document's current version through the web port the way `way` sends it (its
 * `download`, or its `preview` as the viewer does): the status, the body's SHA-256 (hex) and the
 * headers a saved file comes with.
 */
export async function sentFile(
  cookie: string,
  documentId: string,
  way: 'download' | 'preview',
): Promise<{ status: number; sha256: string; headers: Record<string, string | null> }> {
  const response = await fetch(`${webUrl}/api/v1/documents/${documentId}/${way}`, {
    headers: { cookie },
    signal: AbortSignal.timeout(60_000),
  });
  return {
    status: response.status,
    sha256: sha256(Buffer.from(await response.arrayBuffer())),
    headers: Object.fromEntries(sentHeaders.map((name) => [name, response.headers.get(name)])),
  };
}

/** Checks that downloading an unknown document answers 404 `document_not_found`. */
export async function unknownDownloadIs404(cookie: string): Promise<void> {
  const unknown = await get(`/api/v1/documents/${randomUUID()}/download`, cookie);
  expectEqual(unknown.status, 404, 'status');
  expectEqual((JSON.parse(unknown.body) as { code?: unknown }).code, 'document_not_found', 'code');
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Sends the headers of a POST and the first bytes of its body, never the rest, and resolves with
 * the answer, which must come within five seconds. Web's forwarder (Node's fetch) passes the
 * headers on to the api only together with the first bytes of the body, so a few are sent.
 */
export function postBodyStart(
  path: string,
  headers: Record<string, string>,
  bodyStart: string,
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(webUrl + path, { method: 'POST', headers, timeout: 5000 });
    request.on('timeout', () => {
      request.destroy(new Error(`no answer to POST ${path} within 5 seconds`));
    });
    request.on('error', reject);
    request.on('response', (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        request.destroy();
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString(),
          redirectsTo: undefined,
        });
      });
    });
    request.write(bodyStart);
  });
}

/** Retries `check` until it passes or `seconds` run out, then rethrows its last error. */
async function within(seconds: number, check: () => void | Promise<void>): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await sleep(1000);
    }
  }
}

export async function step(
  name: string,
  check: () => void | Promise<void>,
  seconds = 10,
): Promise<void> {
  await within(seconds, check);
  console.log(`ok - ${name}`);
}

/** Fails unless `actual` has the same value as `expected`, compared deeply; key order doesn't matter. */
export function expectEqual(actual: unknown, expected: unknown, what: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

interface MailpitAddress {
  Name: string;
  Address: string;
}

/** The latest email the smoke Mailpit caught for `address`, read over its API; throws when none came. */
export async function latestEmailTo(address: string): Promise<{
  From: MailpitAddress;
  To: MailpitAddress[];
  Subject: string;
  Text: string;
  HTML: string;
}> {
  const query = new URLSearchParams({ query: `to:"${address}"`, limit: '1' });
  const search = await fetch(`${mailpitUrl}/api/v1/search?${query.toString()}`, {
    signal: AbortSignal.timeout(5000),
  });
  const found = (await search.json()) as { messages: { ID: string }[] };
  const id = found.messages[0]?.ID;
  if (id === undefined) throw new Error(`no email to ${address} in the smoke Mailpit`);
  const message = await fetch(`${mailpitUrl}/api/v1/message/${id}`, {
    signal: AbortSignal.timeout(5000),
  });
  return (await message.json()) as Awaited<ReturnType<typeof latestEmailTo>>;
}

export interface Viewer {
  email: string;
  password: string;
}

/** Someone the owner invites, by their email, role, name and password. */
interface Teammate {
  email: string;
  role: 'admin' | 'member' | 'viewer';
  name: string;
  password: string;
}

/**
 * The owner (`ownerCookie`) invites `teammate`, takes the link from Copy invite link, and they
 * join with it, the way a team does. Answers the cookie they are signed in with. Not to be tried
 * again: a second try would find the invite and the person there already.
 */
export async function joinedTeammate(ownerCookie: string, teammate: Teammate): Promise<string> {
  const { email, role, name, password } = teammate;
  const invited = await post('/api/v1/invites', { email, role }, ownerCookie);
  expectEqual(invited.status, 201, 'POST /api/v1/invites status');
  const inviteId = (JSON.parse(invited.body) as { id: string }).id;
  const madeLink = await post(`/api/v1/invites/${inviteId}/link`, {}, ownerCookie);
  expectEqual(madeLink.status, 200, 'POST /api/v1/invites/{id}/link status');
  const token = new URL((JSON.parse(madeLink.body) as { link: string }).link).hash.slice(1);
  const accepted = await fetch(`${webUrl}/api/v1/invites/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, name, password }),
    signal: AbortSignal.timeout(5000),
  });
  expectEqual(accepted.status, 200, 'POST /api/v1/invites/accept status');
  return accepted.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/**
 * Makes a Viewer the way a team does (`joinedTeammate`). Checks the Viewer may list the users (the
 * owner and themself, by id and name only) but may not upload.
 */
export async function makeViewer(ownerCookie: string): Promise<Viewer> {
  const viewer = { email: 'viewer@smoke.example', password: 'quiet meadow reads 7 old maps' };
  let viewerCookie = '';
  // Sent once: trying again would answer differently (the invite and the person already exist).
  await step(
    'a teammate invited as a Viewer joins with the invite link',
    async () => {
      viewerCookie = await joinedTeammate(ownerCookie, {
        ...viewer,
        role: 'viewer',
        name: 'Smoke Viewer',
      });
    },
    0,
  );
  await step(
    'GET /api/v1/users as the Viewer lists the owner and the Viewer, with emails',
    async () => {
      const me = await get('/api/v1/me', ownerCookie);
      const owner = (JSON.parse(me.body) as { user: { id: string; name: string; email: string } })
        .user;
      const listed = await get('/api/v1/users', viewerCookie);
      expectEqual(listed.status, 200, 'GET /api/v1/users status');
      const { items } = JSON.parse(listed.body) as { items: { id: string; name: string }[] };
      const viewerItem = items.find((item) => item.id !== owner.id);
      expectEqual(
        items,
        [
          { id: owner.id, name: owner.name, email: owner.email, deactivated: false },
          { id: viewerItem?.id, name: 'Smoke Viewer', email: viewer.email, deactivated: false },
        ],
        'users',
      );
    },
  );
  await step("the Viewer's upload is refused with 403 not_allowed", async () => {
    const form = new FormData();
    form.append('file', new Blob(['not kept'], { type: 'text/plain' }), 'viewer.txt');
    const refused = await fetch(`${webUrl}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie: viewerCookie },
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    expectEqual(refused.status, 403, 'POST /api/v1/documents status');
    expectEqual(((await refused.json()) as { code?: unknown }).code, 'not_allowed', 'code');
  });
  return viewer;
}

/**
 * Edits the title of document `documentId` as the owner, then checks the Viewer's edit is refused,
 * and answers the new title.
 */
export async function editTitle(
  documentId: string,
  ownerCookie: string,
  viewerCookie: string,
): Promise<string> {
  // "Zürich" is found by the accent-free "zurich" (scripts/smoke-search.ts).
  const title = 'Smoke big file from Zürich';
  await step('PATCH /api/v1/documents/{id} saves a new title and answers 200', async () => {
    const edited = await patch(`/api/v1/documents/${documentId}`, { title }, ownerCookie);
    const saved = (JSON.parse(edited.body) as { title?: unknown }).title;
    expectEqual({ status: edited.status, title: saved }, { status: 200, title }, 'edit');
  });
  await step("the Viewer's edit is refused with 403 not_allowed", async () => {
    const refused = await patch(
      `/api/v1/documents/${documentId}`,
      { title: 'Not mine' },
      viewerCookie,
    );
    expectEqual(refused.status, 403, 'PATCH /api/v1/documents/{id} status');
    expectEqual((JSON.parse(refused.body) as { code?: unknown }).code, 'not_allowed', 'code');
  });
  return title;
}

/**
 * Moves the document `id` to the trash over HTTP, checks that the list, the one-document request
 * and its download then answer as if it weren't there and that the trash lists it, and restores it.
 */
export async function trashAndRestore(cookie: string, id: string): Promise<void> {
  // Sent once: trying again would answer 404 (it is already in the trash).
  await step(
    'DELETE /api/v1/documents/{id} moves the document to the trash and answers 204',
    async () => {
      const moved = await remove(`/api/v1/documents/${id}`, cookie);
      expectEqual(moved.status, 204, 'DELETE /api/v1/documents/{id} status');
    },
    0,
  );
  await step('a document in the trash is not listed, viewed or downloaded', async () => {
    expectEqual(
      (await listDocuments(cookie)).some((listed) => listed.id === id),
      false,
      'listed',
    );
    expectEqual((await get(`/api/v1/documents/${id}`, cookie)).status, 404, 'one-document status');
    expectEqual((await downloadFile(cookie, id)).status, 404, 'download status');
  });
  await step('GET /api/v1/trash lists the document, with when it is deleted for good', async () => {
    const answer = await get('/api/v1/trash', cookie);
    expectEqual(answer.status, 200, 'GET /api/v1/trash status');
    const listed = (
      JSON.parse(answer.body) as { items?: { id: string; deletedForGoodAt?: string }[] }
    ).items;
    const trashed = listed?.find((item) => item.id === id);
    expectEqual(typeof trashed?.deletedForGoodAt, 'string', 'deletedForGoodAt');
  });
  await step(
    'POST /api/v1/trash/{id}/restore brings the document back',
    async () => {
      const restored = await post(`/api/v1/trash/${id}/restore`, {}, cookie);
      expectEqual(restored.status, 204, 'POST /api/v1/trash/{id}/restore status');
      expectEqual(
        (await listDocuments(cookie)).some((listed) => listed.id === id),
        true,
        'listed',
      );
    },
    0,
  );
}

/** Moves the document `id` to the trash over HTTP, then deletes it for good. */
export async function deleteForGood(cookie: string, id: string): Promise<void> {
  // Sent once: trying again would answer 404 (it is already in the trash, then gone).
  await step(
    'DELETE /api/v1/trash/{id} deletes a trashed document for good and answers 204',
    async () => {
      const trashed = await remove(`/api/v1/documents/${id}`, cookie);
      expectEqual(trashed.status, 204, 'move to trash status');
      const gone = await remove(`/api/v1/trash/${id}`, cookie);
      expectEqual(gone.status, 204, 'delete for good status');
      expectEqual((await get(`/api/v1/trash`, cookie)).body.includes(id), false, 'in the trash');
    },
    0,
  );
}

/** The api answers ready through the web port, with its database, storage and queue server ok. */
export async function apiIsReady(): Promise<void> {
  const ready = await get('/api/ready');
  expectEqual(ready.status, 200, 'GET /api/ready status');
  expectEqual(
    JSON.parse(ready.body),
    { status: 'ok', checks: { database: 'ok', storage: 'ok', queue: 'ok' } },
    'readiness',
  );
}

/** Whether `GET /api/v1/setup` reports setup `done`. */
export async function setupIsDone(done: boolean): Promise<void> {
  const setup = await get('/api/v1/setup');
  expectEqual(setup.status, 200, 'GET /api/v1/setup status');
  expectEqual(JSON.parse(setup.body), { done }, 'setup state');
}

/** The signed-in owner's email is not verified yet, so the verify browser flows have something to do. */
export async function ownerIsUnverified(cookie: string): Promise<void> {
  const me = await get('/api/v1/me', cookie);
  expectEqual(me.status, 200, 'GET /api/v1/me status');
  expectEqual(
    (JSON.parse(me.body) as { user?: { emailVerified?: unknown } }).user?.emailVerified,
    false,
    'emailVerified',
  );
}
