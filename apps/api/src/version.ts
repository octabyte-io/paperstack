import { readFileSync } from 'node:fs';
import { z } from 'zod';

/**
 * The running PaperStack's version: the api package's, which a release keeps the same as the root
 * `package.json`'s.
 */
export const paperstackVersion = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))).version;
