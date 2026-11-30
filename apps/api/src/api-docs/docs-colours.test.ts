import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The docs page copies the Frost theme tokens into plain CSS (the api has no Tailwind build), so
 * this keeps the copies the same as packages/ui's stylesheet, which the app itself uses.
 */
const docsCss = readFileSync(new URL('../../docs-page/docs.css', import.meta.url), 'utf8');
const uiCss = readFileSync(
  new URL('../../../../packages/ui/src/styles/frost-theme.css', import.meta.url),
  'utf8',
);

/** The custom properties set in the rule written exactly as `selector {`, by name. */
function tokensOf(css: string, selector: string): Map<string, string> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const start = withoutComments.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`no rule ${selector}`);
  const body = withoutComments.slice(
    withoutComments.indexOf('{', start) + 1,
    withoutComments.indexOf('}', start),
  );
  return new Map(
    body
      .split(';')
      .map((declaration) => /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(declaration))
      .filter((match) => match !== null)
      .map(([, name, value]) => [name ?? '', (value ?? '').replace(/\s+/g, ' ')]),
  );
}

/** The ui token a docs page token copies: `--frost-ink` is `--ink`, with two renamed. */
const renamed: Record<string, string> = {
  '--frost-backdrop': '--bg-image',
  '--frost-on-accent': '--primary-ink',
};
const uiNameOf = (name: string) => renamed[name] ?? name.replace(/^--frost-/, '--');

describe("the docs page's Frost colours", () => {
  for (const [mode, docsRule, uiRule] of [
    ['light', ':root', ':root,\n.light'],
    ['dark', ':root.dark', '.dark'],
  ] as const) {
    it(`are the app's own theme tokens in ${mode} mode`, () => {
      const copies = tokensOf(docsCss, docsRule);
      const theme = tokensOf(uiCss, uiRule);

      expect(copies.size).toBeGreaterThan(15);
      for (const [name, value] of copies) {
        if (name.startsWith('--frost-')) expect(value, name).toBe(theme.get(uiNameOf(name)));
      }
    });
  }
});
