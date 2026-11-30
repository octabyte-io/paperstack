// The standard text of each license an SPDX expression names, from the pinned `spdx-license-list`, for
// a component that states its license but ships no license file (such as sharp's libvips platform
// packages); and the text of each exception it names after `WITH` (such as GCC's runtime library
// exception), from the SPDX license list data copied into spdx-exceptions.json at the release it names.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const licensesFolder = join(
  dirname(createRequire(import.meta.url).resolve('spdx-license-list/package.json')),
  'licenses',
);

const exceptions = (
  JSON.parse(readFileSync(new URL('../spdx-exceptions.json', import.meta.url), 'utf8')) as {
    exceptions: Record<string, string>;
  }
).exceptions;

const tokensOf = (expression: string) =>
  expression.replace(/[()]/g, ' ').split(/\s+/).filter(Boolean);

/** The license ids an SPDX expression names, without its exceptions (the id after `WITH`). */
function licenseIds(expression: string): string[] {
  const tokens = tokensOf(expression);
  return tokens.filter(
    (token, at) => !['AND', 'OR', 'WITH'].includes(token) && tokens[at - 1] !== 'WITH',
  );
}

/**
 * The texts of the exceptions an SPDX expression names after `WITH`, or nothing when one has no
 * known text: an exception changes what its license allows, so its text is part of the license.
 */
export function exceptionTexts(expression: string): string[] | undefined {
  const texts: string[] = [];
  for (const id of tokensOf(expression).filter((_, at, tokens) => tokens[at - 1] === 'WITH')) {
    const text = Object.hasOwn(exceptions, id) ? exceptions[id] : undefined;
    if (text === undefined) return undefined;
    texts.push(text);
  }
  return texts;
}

/**
 * Alpine's name for a part no one holds rights to: there is no license, so no text to pass on. It is
 * not an SPDX id, so the list has no text for it.
 */
const publicDomain = 'Public-Domain';

/** The standard texts of the licenses an SPDX expression names, or nothing when one has none. */
export function standardTexts(expression: string): string[] | undefined {
  const ids = licenseIds(expression);
  if (ids.length === 0) return undefined;
  const texts: string[] = [];
  for (const id of ids.filter((named) => named !== publicDomain)) {
    const file = join(licensesFolder, `${id}.json`);
    if (!/^[\w.+-]+$/.test(id) || !existsSync(file)) return undefined;
    texts.push((JSON.parse(readFileSync(file, 'utf8')) as { licenseText: string }).licenseText);
  }
  return texts;
}
