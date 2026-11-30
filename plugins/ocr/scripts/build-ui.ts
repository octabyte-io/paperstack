// Builds OCR's plugin UI file, `src/ui.tsx` into `dist/ui.js`, for the browser. The dev package's
// build setting leaves React and the SDK's `/ui` entry out: OCR is official, so PaperStack's page draws
// its section natively and supplies both. Run by `build` right after the server code, so dev, the
// tests, the image and the smoke test always load both alike.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { pluginUIBuild } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { build } from 'esbuild';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));

const at = (path: string) => new URL(`../${path}`, import.meta.url).pathname;

const result = await build({
  entryPoints: [at('src/ui.tsx')],
  outfile: at('dist/ui.js'),
  plugins: [pluginUIBuild()],
  platform: 'browser',
  target: 'es2024',
  format: 'esm',
  bundle: true,
  logLevel: 'warning',
  legalComments: 'none',
  metafile: true,
  absWorkingDir: packageFolder,
});
// What the file inlined from outside packages, for the notices generator (ADR 0155), kept out of
// `dist/` so it never ships; its paths are relative to this package.
await mkdir(new URL('../metafiles', import.meta.url), { recursive: true });
await writeFile(new URL('../metafiles/ui.json', import.meta.url), JSON.stringify(result.metafile));
