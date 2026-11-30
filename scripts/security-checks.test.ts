// Keeps docs/security-checks.md true: every test file it names as the proof of a check still exists.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The list's checks: its table rows, without the header and the line under it. */
function checks(list: string): string[] {
  return list
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2);
}

/** The test files a check names as its proof: the backticked paths in its second column. */
function namedFiles(check: string): string[] {
  const proof = check.split('|')[2] ?? '';
  return [...proof.matchAll(/`([\w./[\]-]+\.tsx?)`/g)].map((match) => match[1] ?? '');
}

/** The test files the list names that aren't in the repo. */
function missingFiles(list: string): string[] {
  return checks(list)
    .flatMap(namedFiles)
    .filter((file) => !existsSync(`${root}/${file}`));
}

describe('the list of security checks', () => {
  const list = readFileSync(`${root}/docs/security-checks.md`, 'utf8');

  it('names one test file for every check', () => {
    expect(checks(list).length).toBeGreaterThan(30);
    for (const check of checks(list)) expect(namedFiles(check), check).toHaveLength(1);
  });

  it('names only test files that still exist', () => {
    expect(missingFiles(list)).toEqual([]);
  });

  it('notices a named test file that has gone missing', () => {
    const gone = `${list.trimEnd()}\n| A check whose test was deleted | \`apps/api/src/gone/gone.test.ts\`: "it" | \`pnpm check\` |\n`;

    expect(missingFiles(gone)).toEqual(['apps/api/src/gone/gone.test.ts']);
  });
});
