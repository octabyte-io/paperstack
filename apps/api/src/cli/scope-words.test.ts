import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { scopes } from '../roles/scopes.js';
import { scopeLines } from './scope-words.js';

// The `paperstack plugin` commands word each scope as Settings → Plugins does. The web's words live
// in its own access-tokens module, which the api can't import, so this keeps the two tables equal.

/** Each scope as the web words it, and whether it is strong (it reaches further than seeing). */
async function webScopeWords(): Promise<{ scope: string; words: string; strong: boolean }[]> {
  const source = await readFile(
    new URL('../../../web/src/access-tokens.ts', import.meta.url),
    'utf8',
  );
  return [...source.matchAll(/scope: '([^']+)',\s*words: '([^']+)',\s*reach: '([^']+)'/g)].map(
    ([, scope = '', words = '', reach]) => ({ scope, words, strong: reach !== 'see' }),
  );
}

describe('the command line’s scope words', () => {
  it('match the web’s, every scope with the same words and the same strong ones', async () => {
    const web = await webScopeWords();

    expect(web.map(({ scope }) => scope)).toEqual([...scopes]);
    for (const { scope, words, strong } of web) {
      const [line] = scopeLines([scope as (typeof scopes)[number]]);
      expect(line).toBe(`  ${scope}   ${strong ? `${words}   strong` : words}`);
    }
  });
});
