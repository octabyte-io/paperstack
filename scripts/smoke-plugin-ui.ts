// Plugin UI in `pnpm smoke` (scripts/smoke.ts), on the built images, through the web port, with
// Auto-tag by file type on (scripts/smoke-auto-tag.ts). Before the restart `GET /api/v1/plugin-ui`
// lists Auto-tag's Re-tag button and menu item and its "Auto-tag" section with its UI file's
// address; the file served there is byte for byte the built `plugins/auto-tag/dist/ui.js`, typed
// as JavaScript, never sniffed and cached for good; Auto-tag is "Official", which proves the image
// carries the fingerprints of the UI files it was built with; and the test-only "Big UI", whose UI
// file is over 2 MB, is "Can't be read". After the api and the worker restart the same address
// serves the same bytes, and once Auto-tag is off `plugin-ui` leaves it out.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expectEqual, get, sha256, step, webUrl } from './smoke-http.ts';

/** The UI file of the built Auto-tag, as `pnpm smoke` has Turborepo build it first. */
const builtUIFile = fileURLToPath(new URL('../plugins/auto-tag/dist/ui.js', import.meta.url));

/** One plugin as `GET /api/v1/plugin-ui` lists it. */
interface ListedPluginUI {
  name: string;
  file: string | null;
  toolbar: { key: string; label: string; call: string; kind: string }[];
  actions: { key: string; label: string; call: string; kind: string }[];
  sections: { key: string; title: string; call: string; kind: string }[];
}

/** The plugins `GET /api/v1/plugin-ui` lists for the owner (`cookie`). */
async function pluginUI(cookie: string): Promise<ListedPluginUI[]> {
  const answer = await get('/api/v1/plugin-ui', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugin-ui status');
  return (JSON.parse(answer.body) as { plugins: ListedPluginUI[] }).plugins;
}

/** Checks that `plugin-ui` lists Auto-tag's entries for the owner, and answers its UI file's address. */
async function autoTagIsListed(cookie: string): Promise<string> {
  const autoTag = (await pluginUI(cookie)).find(({ name }) => name === 'auto-tag');
  const entries = (list: ListedPluginUI['toolbar']) =>
    list.map(({ key, label, call, kind }) => ({ key, label, call, kind }));
  expectEqual(
    {
      toolbar: entries(autoTag?.toolbar ?? []),
      actions: entries(autoTag?.actions ?? []),
      sections: (autoTag?.sections ?? []).map(({ key, title, call, kind }) => ({
        key,
        title,
        call,
        kind,
      })),
    },
    {
      toolbar: [{ key: 'retag', label: 'Re-tag', call: 'retag', kind: 'change' }],
      actions: [{ key: 'retag-menu', label: 'Re-tag', call: 'retag', kind: 'change' }],
      sections: [{ key: 'reason', title: 'Auto-tag', call: 'reason', kind: 'read' }],
    },
    'Auto-tag’s entries',
  );
  const file = autoTag?.file ?? '';
  if (!/^\/api\/v1\/plugins\/auto-tag\/ui\/[0-9a-f]+\.js$/u.test(file)) {
    throw new Error(`Auto-tag’s UI file address: got ${JSON.stringify(file)}`);
  }
  return file;
}

/** Checks that `address` serves the built Auto-tag UI file byte for byte, with its headers. */
async function servesBuiltUIFile(cookie: string, address: string): Promise<void> {
  const response = await fetch(webUrl + address, {
    headers: { cookie },
    signal: AbortSignal.timeout(30_000),
  });
  const headers = ['content-type', 'x-content-type-options', 'cache-control'];
  expectEqual(
    {
      status: response.status,
      sha256: sha256(Buffer.from(await response.arrayBuffer())),
      ...Object.fromEntries(headers.map((name) => [name, response.headers.get(name)])),
    },
    {
      status: 200,
      sha256: sha256(readFileSync(builtUIFile)),
      'content-type': 'text/javascript; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, max-age=31536000, immutable',
    },
    'served UI file',
  );
}

/**
 * Before the restart, with Auto-tag on, as the owner (`cookie`): its entries and UI file are
 * listed and served, it is "Official", and Big UI is "Can't be read". Answers the UI file's address.
 */
export async function pluginUIBeforeRestart(cookie: string): Promise<string> {
  let address = '';
  await step(
    'GET /api/v1/plugin-ui lists Auto-tag’s Re-tag button and menu item and its Auto-tag section, with its UI file’s address',
    async () => {
      address = await autoTagIsListed(cookie);
    },
  );
  await step(
    'the UI file at that address is byte for byte the built Auto-tag’s dist/ui.js, as JavaScript, nosniff and cached for good',
    () => servesBuiltUIFile(cookie, address),
  );
  await step('Auto-tag is "Official" in the built image', async () => {
    const answer = await get('/api/v1/plugins/auto-tag', cookie);
    expectEqual(answer.status, 200, 'GET /api/v1/plugins/auto-tag status');
    expectEqual((JSON.parse(answer.body) as { official: string }).official, 'yes', 'official');
  });
  await step('Big UI, whose UI file is over 2 MB, is "Can’t be read"', async () => {
    const answer = await get('/api/v1/plugins', cookie);
    expectEqual(answer.status, 200, 'GET /api/v1/plugins status');
    const { unreadable } = JSON.parse(answer.body) as {
      unreadable: { folder: string; problems: string[] }[];
    };
    expectEqual(
      unreadable.find(({ folder }) => folder === 'big-ui')?.problems,
      ['The UI file dist/ui.js is over 2 MB'],
      'Big UI’s problems',
    );
  });
  return address;
}

/**
 * After the api and the worker restart, with Auto-tag on: `plugin-ui` lists the same address,
 * which serves the same bytes.
 */
export async function pluginUIAfterRestart(cookie: string, address: string): Promise<void> {
  await step(
    'after the restart GET /api/v1/plugin-ui lists Auto-tag’s entries at the same UI file address, which serves the built dist/ui.js byte for byte',
    async () => {
      expectEqual(await autoTagIsListed(cookie), address, 'UI file address');
      await servesBuiltUIFile(cookie, address);
    },
  );
}

/** With Auto-tag off, `plugin-ui` leaves it out. */
export async function pluginUILeavesOutAutoTagOff(cookie: string): Promise<void> {
  await step('GET /api/v1/plugin-ui lists nothing of Auto-tag once it is off', async () => {
    const names = (await pluginUI(cookie)).map(({ name }) => name);
    expectEqual(names.includes('auto-tag'), false, 'Auto-tag listed');
  });
}
