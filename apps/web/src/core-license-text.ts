import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The full text of the core license, the repository root's LICENSE file. Read while the app is
 * built (`next build` runs in `apps/web`): the pages that show it are static, so the image needs no
 * copy of the file.
 */
export function coreLicenseText(): Promise<string> {
  return readFile(path.join(process.cwd(), '../../LICENSE'), 'utf8');
}
