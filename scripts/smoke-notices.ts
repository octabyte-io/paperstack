// The third-party notices an image serves (ADR 0155), fetched through the web port without signing
// in: the file its build wrote from what it ships, pointing to this version's source archive. Also
// the core license the web image serves the same way: its text and the Licenses page.
import { readFileSync } from 'node:fs';

import { sourceArchiveName } from '@paperstack/third-party-notices';

import { coreLicense } from '../packages/core-license/src/core-license.ts';
import { expectEqual, get } from './smoke-http.ts';

/**
 * Checks `path` answers the notices without a session: the generator's heading, an entry for each
 * component `components` names (`<name> <version>`, the package it is compiled into if any, then its
 * license line), and this version's source archive.
 */
async function noticesAreServed(
  path: string,
  version: string,
  components: Readonly<Record<string, RegExp>>,
): Promise<void> {
  const answer = await get(path);
  expectEqual(answer.status, 200, `GET ${path} status`);
  expectEqual(
    answer.body.startsWith('THIRD-PARTY SOFTWARE NOTICES\n'),
    true,
    `GET ${path} starts with the notices heading`,
  );
  for (const [what, name] of Object.entries(components)) {
    const entry = new RegExp(`^${name.source}( \\S+)?\\n(Compiled into .+\\n)?License: `, 'm');
    expectEqual(entry.test(answer.body), true, `GET ${path} lists ${what}`);
  }
  expectEqual(
    answer.body.includes(`/releases/download/v${version}/${sourceArchiveName(version)}`),
    true,
    `GET ${path} points to the source archive of v${version}`,
  );
}

/** Node.js and the package managers its image ships, in both images. */
const nodeItself = { 'Node.js': /Node\.js/, "Node.js's npm": /npm/, "npm's packages": /cacache/ };

/** The api image's notices: its npm packages, what its bundles inlined, its fonts and Alpine packages. */
const apiNoticesAreServed = (version: string) =>
  noticesAreServed('/api/third-party-notices.txt', version, {
    'an npm package': /sharp/,
    "sharp's platform libvips": /@img\/sharp-libvips-linuxmusl-\w+/,
    "the plugin frame's React": /react-dom/,
    "the frame's Inter font": /@fontsource-variable\/inter/,
    "the thumbnails' DejaVu font": /dejavu-fonts-ttf/,
    "Scalar's bundled Vue": /vue/,
    'an Alpine package': /tesseract-ocr/,
    ...nodeItself,
  });

/**
 * The web image's notices: the packages its server carries (sharp's libvips among them) and its
 * client bundles inline (Next.js's compiled copies among them), its Inter font and its Alpine
 * packages.
 */
const webNoticesAreServed = (version: string) =>
  noticesAreServed('/third-party-notices.txt', version, {
    'the Next.js server': /next/,
    "sharp's platform libvips": /@img\/sharp-libvips-linuxmusl-\w+/,
    'a client bundle package': /react-pdf/,
    'the Inter font': /@fontsource-variable\/inter/,
    'a package Next.js compiles into itself': /react-builtin/,
    'an Alpine package': /musl/,
    ...nodeItself,
  });

/**
 * Both images' notices: the api's at `/api/third-party-notices.txt`, the web's at
 * `/third-party-notices.txt`.
 */
export async function imageNoticesAreServed(version: string): Promise<void> {
  await apiNoticesAreServed(version);
  await webNoticesAreServed(version);
}

/**
 * The core license, from the web image without a session: `/license.txt` answers the root LICENSE
 * byte for byte, and the Licenses page shows its name, copyright line and links to both images'
 * notices.
 */
export async function licensesAreServed(): Promise<void> {
  const text = await get('/license.txt');
  expectEqual(text.status, 200, 'GET /license.txt status');
  const rootLicense = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');
  expectEqual(text.body, rootLicense, 'GET /license.txt answers the root LICENSE');
  const page = await get('/licenses');
  expectEqual(page.status, 200, 'GET /licenses status');
  for (const part of [
    coreLicense.name,
    coreLicense.copyrightLine,
    'href="/third-party-notices.txt"',
    'href="/api/third-party-notices.txt"',
  ]) {
    expectEqual(page.body.includes(part), true, `GET /licenses shows ${part}`);
  }
}
