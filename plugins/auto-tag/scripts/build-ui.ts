// Builds auto-tag's plugin UI file, `src/ui.tsx` into `dist/ui.js`, for the browser. The dev package's
// build setting leaves React and the SDK's `/ui` entry out: in the page they are read from the
// copies PaperStack's web app shares. Run by `build` right after the server code, so dev, tests and
// the smoke test always load both alike.
import { pluginUIBuild } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { build } from 'esbuild';

await build({
  entryPoints: [new URL('../src/ui.tsx', import.meta.url).pathname],
  outfile: new URL('../dist/ui.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2024',
  plugins: [pluginUIBuild()],
  legalComments: 'none',
  logLevel: 'warning',
});
