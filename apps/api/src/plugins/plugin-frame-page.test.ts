import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { install, restart, type UIHarness, uiEntry, urlOf } from '../testing/plugin-ui-harness.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// The frame page of a plugin that isn't official (ADR 0105, ADR 0108): one locked-down HTML page
// per plugin, built at start-up with everything inside it, served only to signed-in people where
// the plugin runs, always with the sandbox, the deny-everything CSP and the Permissions-Policy.

const ui = {
  file: 'dist/ui.js',
  css: 'dist/ui.css',
  toolbar: [{ key: 'say-hi', label: 'Say hi', icon: 'hand', call: 'greet' }],
  sections: [{ key: 'count', title: 'Word count', call: 'greet' }],
};
// A UI file that names the end of its own script, as a string might: it must stay inside it.
const script = 'export default { sections: {}, note: "</script><script>alert(1)</script>" };\n';
const style = '.count { color: var(--ink-2); }\n';
const uiFiles = (js = script) => ({ 'dist/ui.js': js, 'dist/ui.css': style });

/** A part PaperStack writes inside every frame page, as the frame package built it. */
const framePart = (name: string) =>
  readFile(createRequire(import.meta.url).resolve(`@paperstack/plugin-frame/${name}`), 'utf8');

/** What `address` answers `cookie`: its status, headers and body. */
async function opened(harness: UIHarness, address: string, cookie = harness.cookie) {
  const answer = await fetch(`${urlOf(harness)}${address}`, { headers: { cookie } });
  return { status: answer.status, headers: answer.headers, body: await answer.text() };
}

/** The frame address `plugin-ui` gives plugin `name` (it must be listed with one). */
async function frameOf(harness: UIHarness, name: string): Promise<string> {
  const frame = (await uiEntry(harness, name))?.frame;
  if (typeof frame !== 'string') throw new Error(`${name} is listed with no frame address`);
  return frame;
}

/** The text inside each `<script>` of `page`, in order, with the tag's attributes. */
const scriptsOf = (page: string) =>
  [...page.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gu)].map(([, attributes, text]) => ({
    attributes: attributes ?? '',
    text: text ?? '',
  }));

/** The text inside each `<style>` of `page`, in order. */
const stylesOf = (page: string) =>
  [...page.matchAll(/<style>([\s\S]*?)<\/style>/gu)].map(([, text]) => text ?? '');

const sha256 = (text: string) => createHash('sha256').update(text).digest('base64');

describe('the frame page of a plugin that is not official', () => {
  const folder = TestPluginsFolder.make();
  const built = TestPluginsFolder.make();
  let harness: UIHarness;

  beforeAll(async () => {
    await addGreeter(folder, 'word-count', { ui }, uiFiles());
    await addGreeter(folder, 'tally', { ui }, uiFiles());
    await addGreeter(folder, 'unused', { ui }, uiFiles());
    for (const into of [folder, built]) await addGreeter(into, 'hello', { ui }, uiFiles());
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      builtPlugins: built.path,
    });
    await install(harness, 'word-count');
    await install(harness, 'tally');
    await install(harness, 'hello');
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('is listed in plugin-ui with its section and its frame address instead of UI file addresses', async () => {
    expect(await uiEntry(harness, 'word-count')).toMatchObject({
      file: null,
      css: null,
      frame: expect.stringMatching(
        /^\/api\/v1\/plugins\/word-count\/ui\/[0-9a-f]{64}\/frame$/u,
      ) as unknown,
      sections: [{ key: 'count', title: 'Word count', call: 'greet', kind: 'read' }],
    });
    expect(await uiEntry(harness, 'hello')).toMatchObject({
      file: expect.stringMatching(/\.js$/u) as unknown,
      css: expect.stringMatching(/\.css$/u) as unknown,
      frame: null,
    });
  });

  it('is always sent locked down: the exact CSP, its hashes matching its scripts, the Permissions-Policy, nosniff and cached for good', async () => {
    const page = await opened(harness, await frameOf(harness, 'word-count'));

    expect(page.status).toBe(200);
    const hashes = scriptsOf(page.body).map(({ text }) => `'sha256-${sha256(text)}'`);
    expect(hashes).toHaveLength(2);
    expect(page.headers.get('content-security-policy')).toBe(
      `sandbox allow-scripts allow-forms; default-src 'none'; script-src ${hashes.join(' ')}; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
    );
    expect(page.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), fullscreen=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), screen-wake-lock=(), publickey-credentials-get=(), accelerometer=(), gyroscope=(), magnetometer=()',
    );
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  });

  it('holds the starter code, the UI file, the frame stylesheet, the plugin’s CSS and the font inline, loading nothing', async () => {
    const page = await opened(harness, await frameOf(harness, 'word-count'));

    const scripts = scriptsOf(page.body);
    expect(scripts.map(({ attributes }) => attributes)).toEqual(['', ' type="module"']);
    expect(scripts[0]?.text).toBe(await framePart('starter.js'));
    // The one change the page makes to the UI file: `<` written as `\x3C` where it would end or
    // open a script, which means the same in JavaScript.
    expect(scripts[1]?.text).toBe(
      'export default { sections: {}, note: "\\x3C/script>\\x3Cscript>alert(1)\\x3C/script>" };\n',
    );
    expect(stylesOf(page.body)).toEqual([
      await framePart('frame.css'),
      style,
      await framePart('font.css'),
    ]);
    expect(await framePart('font.css')).toContain('src:url(data:font/woff2;base64,');
    expect(page.body).not.toMatch(/<script[^>]*\ssrc=|<link/iu);
  });

  it('answers 401 to someone signed out', async () => {
    expect((await opened(harness, await frameOf(harness, 'word-count'), '')).status).toBe(401);
  });

  it('answers a plain 404 to a plugin that is unknown, not installed, official, or at a fingerprint it doesn’t have', async () => {
    const address = await frameOf(harness, 'word-count');
    const fingerprint = address.split('/')[6] ?? '';
    const at = (name: string) => `/api/v1/plugins/${name}/ui/${fingerprint}/frame`;
    const answers = await Promise.all(
      [
        at('nobody'),
        at('unused'),
        at('hello'),
        `/api/v1/plugins/word-count/ui/${'0'.repeat(64)}/frame`,
        `/api/v1/plugins/word-count/ui/not-a-fingerprint/frame`,
      ].map((path) => opened(harness, path)),
    );

    const first = answers[0];
    expect(first?.status).toBe(404);
    for (const answer of answers) expect(answer.body).toBe(first?.body);
  });

  it('answers 404 once the plugin is off, and again once it is back on', async () => {
    const address = await frameOf(harness, 'tally');
    await install(harness, 'tally', false);
    expect((await opened(harness, address)).status).toBe(404);
    await install(harness, 'tally', true);
    expect((await opened(harness, address)).status).toBe(200);
  });

  it('keeps the same bytes across a restart, and a changed UI file gets a new fingerprint, the old one 404', async () => {
    const address = await frameOf(harness, 'word-count');
    const before = await opened(harness, address);
    await restart(harness);
    expect(await frameOf(harness, 'word-count')).toBe(address);
    expect((await opened(harness, address)).body).toBe(before.body);

    await addGreeter(folder, 'word-count', { ui }, uiFiles('export default { sections: {} };\n'));
    await restart(harness);
    const changed = await frameOf(harness, 'word-count');

    expect(changed).not.toBe(address);
    expect((await opened(harness, address)).status).toBe(404);
    expect((await opened(harness, changed)).status).toBe(200);
  });

  it('answers 404 while the plugin is held off', async () => {
    const address = await frameOf(harness, 'word-count');
    // The same UI files, so the same page, but it no longer fits this PaperStack.
    await addGreeter(
      folder,
      'word-count',
      { paperstack: '>=99', ui },
      uiFiles('export default { sections: {} };\n'),
    );
    await restart(harness);

    expect((await opened(harness, address)).status).toBe(404);
  });
});
