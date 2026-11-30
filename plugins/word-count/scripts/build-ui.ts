// Builds Word count's plugin UI file, `src/ui.tsx` into `dist/ui.js`, for the browser, with the
// dev package's build setting: it leaves React and the SDK's `/ui` entry out, as the page (or, for this
// plugin, the sandboxed frame) supplies them. Run by `build` right after the server code, so dev,
// tests and the smoke test always load both alike.
import { pluginUIBuild } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { build } from 'esbuild';

const folder = new URL('..', import.meta.url).pathname;

await build({
  absWorkingDir: folder,
  entryPoints: ['src/ui.tsx'],
  outfile: 'dist/ui.js',
  plugins: [pluginUIBuild()],
  platform: 'browser',
  target: 'es2024',
  format: 'esm',
  bundle: true,
  logLevel: 'warning',
  legalComments: 'none',
});
