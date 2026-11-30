import { readFileSync } from 'node:fs';

/** This package's own version: the PaperStack version it was released with (ADR 0043). */
export const devPackageVersion = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;
