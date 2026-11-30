// A throwaway repo for the docs checks' bad samples (scripts/docs*.test.ts).
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A throwaway repo holding just the given files, for a bad sample. */
export function sampleRepo(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'paperstack-docs-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}
