// What each of the SDK's bundles inlined from outside packages, for the notices generator (ADR 0155):
// esbuild's metafile, written to `metafiles/` (never packed: only `dist/` is), its paths relative
// to this package.
import { fileURLToPath } from 'node:url';

import { saveMetafile as save } from '@paperstack/third-party-notices/metafile';
import type { Metafile } from 'esbuild';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));

/** The build options that make esbuild report the metafile, its paths relative to this package. */
export const withMetafile = { metafile: true, absWorkingDir: packageFolder } as const;

/** Writes a build's metafile as `metafiles/<name>.json`. */
export function saveMetafile(name: string, result: { metafile: Metafile }): void {
  save(packageFolder, name, result.metafile);
}
