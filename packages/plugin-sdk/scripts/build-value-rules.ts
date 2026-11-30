// Builds the main entry's field value rules into `dist/value-rules.js`, in place of the file
// TypeScript writes for them (its types stay, written out in the SDK). The private document rules
// package they come from is bundled in, so the published SDK names no `@paperstack/*` package
// (ADR 0104); the SDK's own dependencies (`zod`) stay outside, shared with the plugin's copies.
import { build } from 'esbuild';

import { saveMetafile, withMetafile } from './metafile.ts';

import sdkPackage from '../package.json' with { type: 'json' };

const result = await build({
  entryPoints: [new URL('../src/value-rules.ts', import.meta.url).pathname],
  outfile: new URL('../dist/value-rules.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  external: Object.keys(sdkPackage.dependencies),
  legalComments: 'none',
  logLevel: 'warning',
  ...withMetafile,
});
saveMetafile('value-rules', result);
