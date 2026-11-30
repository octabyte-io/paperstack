// Sandboxed plugin frames in `pnpm smoke` (scripts/smoke.ts), on the built images, through the web
// port, with the community Word count example (not official) in the plugins folder. Before the
// restart the owner turns Word count on; `GET /api/v1/plugin-ui` lists it sandboxed (its section
// with a frame address, no UI file address); its frame page answers `200` with the exact
// sandboxing CSP (each script hash matching its inline script), Permissions-Policy, nosniff and
// cached for good, loading nothing, and `401` signed out; every web page carries the web CSP and
// `/api/*` answers don't; an uploaded text PDF's file text is `read`, through Word count too; a
// Viewer who may see a document in a limited folder is refused it through Word count (`404`); and
// a cookie read sent with `Origin: null` is refused. After the api and the worker restart the
// frame address and its bytes are the same, and once Word count is off the page answers `404`.
import { createHash } from 'node:crypto';
import { textPdf } from '@paperstack/config/test-files';
import { uploadOnce } from './smoke-file-texts.ts';
import {
  deleteForGood,
  expectEqual,
  get,
  patch,
  post,
  put,
  remove,
  sha256,
  step,
  webUrl,
} from './smoke-http.ts';

/** The header that sends a request through a plugin's screen (as our page does for a section). */
const throughPlugin = { 'paperstack-plugin': 'word-count' };

/** The web app's own Content-Security-Policy, on every page but `/api/*`. */
const webPolicy = "frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

/** The Permissions-Policy every frame page is sent with. */
const framePermissions =
  'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), fullscreen=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), screen-wake-lock=(), publickey-credentials-get=(), accelerometer=(), gyroscope=(), magnetometer=()';

/** How long reading a PDF's text may take: the worker's first PDF may start Poppler. */
const readingSeconds = 60;

/** A GET through the web port with `headers`, never following a redirect. */
function send(path: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(webUrl + path, {
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
}

/** Word count as `GET /api/v1/plugin-ui` lists it for `cookie`, if it does. */
async function listedWordCount(cookie: string) {
  const answer = await get('/api/v1/plugin-ui', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugin-ui status');
  const { plugins } = JSON.parse(answer.body) as {
    plugins: {
      name: string;
      file: string | null;
      css: string | null;
      frame: string | null;
      sections: { key: string; title: string }[];
    }[];
  };
  return plugins.find(({ name }) => name === 'word-count');
}

/** Checks that `plugin-ui` lists Word count sandboxed for `cookie`, and answers its frame address. */
async function sandboxedWordCount(cookie: string): Promise<string> {
  const listed = await listedWordCount(cookie);
  expectEqual(
    {
      file: listed?.file,
      css: listed?.css,
      sections: listed?.sections.map(({ key, title }) => ({ key, title })),
    },
    { file: null, css: null, sections: [{ key: 'count', title: 'Word count' }] },
    'Word count in plugin-ui',
  );
  const frame = listed?.frame ?? '';
  if (!/^\/api\/v1\/plugins\/word-count\/ui\/[0-9a-f]{64}\/frame$/u.test(frame)) {
    throw new Error(`Word count's frame address: got ${JSON.stringify(frame)}`);
  }
  return frame;
}

/** The policy a frame page holding `page` must carry: its own two inline scripts by hash. */
function policyOf(page: string): string {
  const scripts = [...page.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/gu)].map(
    ([, text = '']) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`,
  );
  expectEqual(scripts.length, 2, 'inline scripts in the frame page');
  return [
    'sandbox allow-scripts allow-forms',
    "default-src 'none'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/** Checks the frame page at `address` for `cookie`: its headers, loading nothing; answers its SHA-256. */
async function servedFramePage(cookie: string, address: string): Promise<string> {
  const response = await send(address, { cookie });
  const bytes = Buffer.from(await response.arrayBuffer());
  const page = bytes.toString('utf8');
  const headers = [
    'content-type',
    'content-security-policy',
    'permissions-policy',
    'x-content-type-options',
    'cache-control',
  ];
  expectEqual(
    {
      status: response.status,
      ...Object.fromEntries(headers.map((name) => [name, response.headers.get(name)])),
      loadsSomething: /<script[^>]*\ssrc=|<link\b/iu.test(page),
    },
    {
      status: 200,
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': policyOf(page),
      'permissions-policy': framePermissions,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=31536000, immutable',
      loadsSomething: false,
    },
    'served frame page',
  );
  return sha256(bytes);
}

/** Word count's frame page as listed and served before the restart, to compare after it. */
export interface FramePageServed {
  address: string;
  sha256: string;
}

/** Turns Word count on as the owner (`cookie`), approving `documents:read`; each sent once. */
async function wordCountIsTurnedOn(cookie: string): Promise<void> {
  await step(
    'POST /api/v1/plugins/word-count/install and /enable turn Word count on, approving documents:read',
    async () => {
      const installed = await post('/api/v1/plugins/word-count/install', {}, cookie);
      expectEqual(installed.status, 200, 'install status');
      const enabled = await post(
        '/api/v1/plugins/word-count/enable',
        { approvedScopes: ['documents:read'] },
        cookie,
      );
      expectEqual(enabled.status, 200, 'enable status');
    },
    0,
  );
}

/** Every web page carries the web CSP, signed in (`cookie`) or out; `/api/*` answers don't. */
async function webPagesCarryTheirPolicy(cookie: string, frame: string): Promise<void> {
  await step(
    "every web page carries the web CSP (frame-ancestors 'none', frame-src 'self') and /api/* answers don't",
    async () => {
      const policyOn = async (path: string, headers: Record<string, string> = {}) =>
        (await send(path, headers)).headers.get('content-security-policy');
      expectEqual(
        {
          signedOut: await policyOn('/sign-in'),
          redirect: await policyOn('/'),
          home: await policyOn('/', { cookie }),
          plugins: await policyOn('/settings/plugins', { cookie }),
          health: await policyOn('/api/health'),
          pluginUI: await policyOn('/api/v1/plugin-ui', { cookie }),
          frameIsItsOwn: (await policyOn(frame, { cookie }))?.startsWith('sandbox '),
        },
        {
          signedOut: webPolicy,
          redirect: webPolicy,
          home: webPolicy,
          plugins: webPolicy,
          health: null,
          pluginUI: null,
          frameIsItsOwn: true,
        },
        'Content-Security-Policy',
      );
    },
  );
}

/** Document `id`'s file text for `headers`, as status and answer. */
async function fileText(id: string, headers: Record<string, string>) {
  const response = await send(`/api/v1/documents/${id}/text`, headers);
  const answer = (await response.json()) as { state?: string; text?: string; code?: string };
  return { status: response.status, ...answer };
}

/**
 * A text PDF's file text is read, as the owner (`cookie`) and through Word count; a Viewer
 * (`viewerCookie`) who may see a document in a limited folder gets it alone but not through Word
 * count. Both documents and the folder are deleted for good after, so no later step meets them.
 */
async function fileTextThroughWordCount(cookie: string, viewerCookie: string): Promise<void> {
  const readId = await uploadOnce(cookie, { name: 'smoke-word-count.pdf', bytes: textPdf() });
  await step(
    'GET /api/v1/documents/{id}/text answers the uploaded PDF’s text "read", through Word count too',
    async () => {
      const own = await fileText(readId, { cookie });
      const through = await fileText(readId, { cookie, ...throughPlugin });
      expectEqual(
        { status: own.status, state: own.state, through: through.status, same: through.text },
        { status: 200, state: 'read', through: 200, same: own.text },
        'file text',
      );
      if (!own.text) throw new Error('the uploaded PDF’s file text is empty');
    },
    readingSeconds,
  );

  const hiddenId = await uploadOnce(cookie, {
    name: 'smoke-word-count-hidden.pdf',
    bytes: textPdf(),
  });
  let folderId = '';
  await step(
    'a Viewer given a limited folder sees its document, but gets 404 for it through Word count',
    async () => {
      const made = await post(
        '/api/v1/folders',
        { name: `Smoke Word count limited ${String(Date.now())}`, parentId: null },
        cookie,
      );
      expectEqual(made.status, 201, 'POST /api/v1/folders status');
      folderId = (JSON.parse(made.body) as { id: string }).id;
      const limited = await put(`/api/v1/folders/${folderId}/access/limited`, cookie, {
        limited: true,
      });
      expectEqual(limited.status, 200, 'limit the folder status');
      const viewer = (
        JSON.parse((await get('/api/v1/me', viewerCookie)).body) as {
          user: { id: string };
        }
      ).user;
      const named = await put(`/api/v1/folders/${folderId}/access/people/${viewer.id}`, cookie, {
        level: 'view',
      });
      expectEqual(named.status, 200, 'give the Viewer the folder status');
      const moved = await patch(`/api/v1/documents/${hiddenId}`, { folderId }, cookie);
      expectEqual(moved.status, 200, 'move into the folder status');
      const own = await fileText(hiddenId, { cookie: viewerCookie });
      const through = await fileText(hiddenId, { cookie: viewerCookie, ...throughPlugin });
      expectEqual(
        { own: own.status, through: through.status, code: through.code },
        { own: 200, through: 404, code: 'document_not_found' },
        'the Viewer’s file text',
      );
    },
    0,
  );
  await deleteForGood(cookie, readId);
  await deleteForGood(cookie, hiddenId);
  await step('DELETE /api/v1/folders/{id} deletes the emptied limited folder', async () => {
    expectEqual((await remove(`/api/v1/folders/${folderId}`, cookie)).status, 204, 'status');
  });
}

/**
 * Before the restart, as the owner (`cookie`) and the Viewer (`viewerCookie`): Word count turned
 * on is listed sandboxed, its frame page served locked down, and its screen's requests judged: a
 * file text read through it, the Viewer refused a document in a limited folder, and a cookie read
 * with `Origin: null` refused. Answers its frame page, to compare after the restart.
 */
export async function pluginFramesBeforeRestart(
  cookie: string,
  viewerCookie: string,
): Promise<FramePageServed> {
  await wordCountIsTurnedOn(cookie);
  let address = '';
  await step(
    'GET /api/v1/plugin-ui lists Word count sandboxed: its section with a frame address, no UI file address',
    async () => {
      address = await sandboxedWordCount(cookie);
    },
  );
  let served = '';
  await step(
    'Word count’s frame page answers 200 with the exact sandboxing CSP, its hashes matching its scripts, the Permissions-Policy, nosniff and cached for good, loading nothing',
    async () => {
      served = await servedFramePage(cookie, address);
    },
  );
  await step('Word count’s frame page answers 401 signed out', async () => {
    expectEqual((await send(address)).status, 401, 'status');
  });
  await webPagesCarryTheirPolicy(cookie, address);
  await fileTextThroughWordCount(cookie, viewerCookie);
  await step('a cookie read sent with Origin: null is refused with 403 csrf_rejected', async () => {
    const refused = await send('/api/v1/documents', { cookie, origin: 'null' });
    const { code } = (await refused.json()) as { code?: string };
    expectEqual({ status: refused.status, code }, { status: 403, code: 'csrf_rejected' }, 'answer');
  });
  return { address, sha256: served };
}

/**
 * After the api and the worker restart, as the owner (`cookie`): the same frame address serves the
 * same bytes; then Word count is turned off and its frame page answers `404`, and it is uninstalled.
 */
export async function pluginFramesAfterRestart(
  cookie: string,
  before: FramePageServed,
): Promise<void> {
  await step(
    'after the restart plugin-ui lists Word count at the same frame address, which serves the same bytes',
    async () => {
      expectEqual(await sandboxedWordCount(cookie), before.address, 'frame address');
      expectEqual(await servedFramePage(cookie, before.address), before.sha256, 'SHA-256');
    },
    30,
  );
  await step(
    'once Word count is off its frame page answers 404, and it uninstalls',
    async () => {
      const off = await post('/api/v1/plugins/word-count/disable', {}, cookie);
      expectEqual(off.status, 200, 'disable status');
      expectEqual((await send(before.address, { cookie })).status, 404, 'frame page status');
      const gone = await remove('/api/v1/plugins/word-count?data=delete', cookie);
      expectEqual(gone.status, 204, 'uninstall status');
    },
    0,
  );
}
