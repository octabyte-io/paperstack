import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import { callApi } from '../testing/folder-access.js';
import {
  install,
  restart,
  type UIEntry,
  type UIHarness,
  uiEntry,
  urlOf,
} from '../testing/plugin-ui-harness.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// Plugin UI files (ADR 0096) and official plugins (ADR 0090): the api reads each plugin's UI file
// and CSS at start-up and serves them to signed-in people at addresses carrying a fingerprint of
// their content; an official name counts as official only with the very UI files of the copy this
// PaperStack was built with (here, a "built copy" folder the test writes, as the build does).

const ui = {
  file: 'dist/ui.js',
  css: 'dist/ui.css',
  toolbar: [{ key: 'say-hi', label: 'Say hi', icon: 'hand', call: 'greet' }],
  sections: [{ key: 'greeting', title: 'Greeting', call: 'greet' }],
};
const script = 'export const sections = {};\n';
const style = '.greeting { color: var(--foreground); }\n';
const uiFiles = (js = script, css = style) => ({ 'dist/ui.js': js, 'dist/ui.css': css });

/** The Settings → Plugins record of plugin `name`, as the owner gets it. */
async function record(harness: UIHarness, name: string) {
  const answer = await callApi(urlOf(harness), harness.cookie, 'GET', `/api/v1/plugins/${name}`);
  return JSON.parse(answer.text) as { official: string; state: string; problems: string[] };
}

/** The `unreadable` entry of folder `folder` in the plugin list, as the owner gets it. */
async function unreadable(harness: UIHarness, folder: string) {
  const answer = await callApi(urlOf(harness), harness.cookie, 'GET', '/api/v1/plugins');
  const list = JSON.parse(answer.text) as { unreadable: { folder: string; problems: string[] }[] };
  return list.unreadable.find((entry) => entry.folder === folder);
}

/** What `address` answers `cookie`: its status, the headers that matter and its body. */
async function fetched(harness: UIHarness, address: string, cookie = harness.cookie) {
  const answer = await fetch(`${urlOf(harness)}${address}`, { headers: { cookie } });
  return {
    status: answer.status,
    type: answer.headers.get('content-type'),
    sniff: answer.headers.get('x-content-type-options'),
    cache: answer.headers.get('cache-control'),
    body: await answer.text(),
  };
}

describe('serving plugin UI files', () => {
  const folder = TestPluginsFolder.make();
  const built = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    for (const into of [folder, built]) {
      await addGreeter(into, 'hello', { ui }, uiFiles());
    }
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: built.path,
    });
    await install(harness, 'hello');
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('serves the UI file as JavaScript and the CSS as CSS, never sniffed and cached for good', async () => {
    const entry = await uiEntry(harness, 'hello');

    expect(entry?.file).toMatch(/^\/api\/v1\/plugins\/hello\/ui\/[0-9a-f]+\.js$/u);
    expect(entry?.css).toMatch(/^\/api\/v1\/plugins\/hello\/ui\/[0-9a-f]+\.css$/u);
    const cachedForGood = 'private, max-age=31536000, immutable';
    expect(await fetched(harness, entry?.file ?? '')).toEqual({
      status: 200,
      type: 'text/javascript; charset=utf-8',
      sniff: 'nosniff',
      cache: cachedForGood,
      body: script,
    });
    expect(await fetched(harness, entry?.css ?? '')).toEqual({
      status: 200,
      type: 'text/css; charset=utf-8',
      sniff: 'nosniff',
      cache: cachedForGood,
      body: style,
    });
  });

  it('serves them to signed-in people only', async () => {
    const entry = await uiEntry(harness, 'hello');

    expect((await fetched(harness, entry?.file ?? '', '')).status).toBe(401);
  });

  it('answers 404 to an unknown fingerprint, or one of another plugin', async () => {
    const entry = await uiEntry(harness, 'hello');

    expect((await fetched(harness, `/api/v1/plugins/hello/ui/${'0'.repeat(64)}.js`)).status).toBe(
      404,
    );
    expect((await fetched(harness, entry?.file?.replace('.js', '.css') ?? '')).status).toBe(404);
    expect((await fetched(harness, entry?.file?.replace('hello', 'greeter') ?? '')).status).toBe(
      404,
    );
  });

  it('keeps the address for the same bytes and gives changed bytes a new one, the old one 404', async () => {
    const first = await uiEntry(harness, 'hello');
    await restart(harness);
    expect(await uiEntry(harness, 'hello')).toEqual(first);

    for (const into of [folder, built]) {
      await addGreeter(into, 'hello', { ui }, uiFiles('export const sections = { a: 1 };\n'));
    }
    await restart(harness);
    const changed = await uiEntry(harness, 'hello');

    expect(changed?.file).not.toBe(first?.file);
    expect(changed?.css).toBe(first?.css);
    expect((await fetched(harness, first?.file ?? '')).status).toBe(404);
    expect((await fetched(harness, changed?.file ?? '')).body).toBe(
      'export const sections = { a: 1 };\n',
    );
  });
});

describe('plugin UI files that are broken', () => {
  const folder = TestPluginsFolder.make();
  const big = 'x'.repeat(2 * 1024 * 1024 + 1);
  let harness: UIHarness;

  beforeAll(async () => {
    await addGreeter(folder, 'missing-ui', { ui: { ...ui, css: undefined } }, {});
    await addGreeter(folder, 'empty-ui', { ui }, uiFiles(''));
    await addGreeter(
      folder,
      'latin-ui',
      { ui },
      {
        ...uiFiles(),
        'dist/ui.css': Buffer.from([0x2e, 0x61, 0xe9, 0x7b, 0x7d]),
      },
    );
    await addGreeter(folder, 'big-ui', { ui }, uiFiles(script, big));
    await addGreeter(
      folder,
      'outside-ui',
      { ui: { ...ui, file: '../hello/dist/ui.js', css: undefined } },
      {},
    );
    await addGreeter(folder, 'hello', { ui }, uiFiles());
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it.each([
    ['missing-ui', 'The UI file dist/ui.js is missing'],
    ['empty-ui', 'The UI file dist/ui.js is empty'],
    ['latin-ui', 'The UI CSS file dist/ui.css is not valid UTF-8'],
    ['big-ui', 'The UI CSS file dist/ui.css is over 2 MB'],
    ['outside-ui', 'The UI file ../hello/dist/ui.js is outside the plugin’s folder'],
  ])('makes %s "Can’t be read": %s', async (name, problem) => {
    expect(await unreadable(harness, name)).toEqual({ folder: name, problems: [problem] });
  });

  it('serves nothing of a plugin whose UI file broke since the last start', async () => {
    await install(harness, 'hello');
    const working = await uiEntry(harness, 'hello');
    await addGreeter(folder, 'hello', { ui }, uiFiles(script, ''));
    await restart(harness);

    expect(await uiEntry(harness, 'hello')).toBeUndefined();
    expect((await fetched(harness, working?.file ?? '')).status).toBe(404);
    expect((await fetched(harness, working?.css ?? '')).status).toBe(404);
  });
});

describe('official plugins', () => {
  const folder = TestPluginsFolder.make();
  const built = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    // The built copy: Hello and Auto-tag as this PaperStack was built with them.
    await addGreeter(built, 'hello', { ui }, uiFiles());
    await addGreeter(built, 'auto-tag', { ui }, uiFiles());
    // The plugins folder: Hello unchanged, Auto-tag with an edited CSS file, a look-alike of Hello,
    // and Greeter, which is not on the list.
    await addGreeter(folder, 'hello', { ui }, uiFiles());
    await addGreeter(folder, 'auto-tag', { ui }, uiFiles(script, '.greeting { color: red; }\n'));
    await addGreeter(folder, 'helo', { ui }, uiFiles());
    await addGreeter(folder, 'greeter', { ui: { toolbar: ui.toolbar } });
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: built.path,
    });
    for (const name of ['hello', 'auto-tag', 'helo', 'greeter']) await install(harness, name);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it.each([
    ['hello', 'yes'],
    ['auto-tag', 'not_the_official_copy'],
    ['helo', 'no'],
    ['greeter', 'no'],
  ])('says whether %s is official: %s', async (name, official) => {
    expect(await record(harness, name)).toMatchObject({ official });
  });

  it('lists every copy in plugin-ui, but only the official one as native, the others framed', async () => {
    const answer = await callApi(urlOf(harness), harness.cookie, 'GET', '/api/v1/plugin-ui');
    const { plugins } = JSON.parse(answer.text) as { plugins: UIEntry[] };

    // An edited copy and a look-alike are listed as any plugin that isn't official: never their
    // UI file, their section in a frame instead.
    expect(
      plugins.map(({ name, file, frame, sections }) => ({
        name,
        native: file !== null,
        framed: frame !== null,
        sections: sections.length,
      })),
    ).toEqual([
      { name: 'auto-tag', native: false, framed: true, sections: 1 },
      { name: 'greeter', native: false, framed: false, sections: 0 },
      { name: 'hello', native: true, framed: false, sections: 1 },
      { name: 'helo', native: false, framed: true, sections: 1 },
    ]);
  });

  it('still runs a plugin that is not the official copy', async () => {
    // Being official decides only how its screens show, never whether the plugin runs.
    expect(await record(harness, 'auto-tag')).toMatchObject({ state: 'enabled', problems: [] });
  });
});

describe('an official name with no UI file', () => {
  const folder = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    await addGreeter(folder, 'hello', { ui: { toolbar: ui.toolbar } });
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: TestPluginsFolder.make().path,
    });
    await install(harness, 'hello');
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('is official by its name alone, with no UI addresses', async () => {
    expect(await record(harness, 'hello')).toMatchObject({ official: 'yes' });
    expect(await uiEntry(harness, 'hello')).toMatchObject({ file: null, css: null });
  });
});
