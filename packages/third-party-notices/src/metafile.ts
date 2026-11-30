// Where a build keeps what a bundle inlined from outside packages, for the notices generator (ADR
// 0155): its esbuild metafile (or one shaped like it, naming each input file), written to the
// package's `metafiles/` folder, kept out of `dist/` so it never ships or gets packed. Its input paths
// are relative to the package folder, where the build ran esbuild (`absWorkingDir`).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** What the generator reads of a metafile: each input file the bundle inlined, by its path. */
export interface BundleInputs {
  readonly inputs: Readonly<Record<string, unknown>>;
}

/** Writes `metafile` as `<packageFolder>/metafiles/<name>.json`. */
export function saveMetafile(packageFolder: string, name: string, metafile: BundleInputs): void {
  const folder = join(packageFolder, 'metafiles');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${name}.json`), JSON.stringify(metafile));
}
