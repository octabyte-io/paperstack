// Builds the parts PaperStack writes inside every sandboxed plugin's frame page (ADR 0105), into
// `dist/`: the frame starter code (`starter.js`, one script with its own React and the SDK's `/ui`
// entry), the frame-only Frost stylesheet (`frame.css`) and Inter for Latin letters as a data font
// (`font.css`). The same sources always give the same bytes, so a frame page's fingerprint only
// changes when one of them does.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { relative } from 'node:path';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import postcss from 'postcss';
import { saveMetafile } from '@paperstack/third-party-notices/metafile';

const packageFolder = new URL('../', import.meta.url).pathname;
const dist = new URL('../dist/', import.meta.url);
const source = (name: string) => new URL(`../src/${name}`, import.meta.url).pathname;
await mkdir(dist, { recursive: true });

const starter = await build({
  entryPoints: [source('starter.ts')],
  outfile: new URL('starter.js', dist).pathname,
  write: false,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2024',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
  absWorkingDir: packageFolder,
});
// What each part inlined from outside packages, for the notices generator (ADR 0155).
saveMetafile(packageFolder, 'starter', starter.metafile);
// The page carries the starter code inside a `<script>`, so it is written ready for that: each `<`
// that would end it or open a comment or another script as `\x3C`, which JavaScript reads the same
// in a string (React's own code holds such a string).
for (const file of starter.outputFiles) {
  await writeFile(file.path, file.text.replace(/<(?=\/?script|!--)/giu, '\\x3C'));
}

const stylesheet = await postcss([tailwind({ optimize: { minify: true } })]).process(
  await readFile(source('frame.css'), 'utf8'),
  { from: source('frame.css') },
);
await writeFile(new URL('frame.css', dist), stylesheet.css);

// Inter's Latin letters only; other alphabets use the system font. The face is the app's own
// (`@fontsource-variable/inter`), under the name the Frost theme's `font-sans` asks for.
const fontFile = createRequire(import.meta.url).resolve(
  '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
);
const font = (await readFile(fontFile)).toString('base64');
// The font's package, named as esbuild would name an input it inlined.
saveMetafile(packageFolder, 'font', {
  inputs: { [relative(packageFolder, fontFile)]: { bytes: font.length } },
});
const latin =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
await writeFile(
  new URL('font.css', dist),
  `@font-face{font-family:'Inter Variable';font-style:normal;font-display:swap;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format('woff2-variations');unicode-range:${latin}}`,
);
