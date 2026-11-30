// A deprecated SDK, `/ui` or api client name carries a `@deprecated Use X instead (since 1.N)` doc
// tag (ADR 0143), and editors strike it through only if the tag reaches the published declarations.
// Nothing is deprecated today, so each published package's own build settings declare a hand-made
// deprecated export here.
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const packages = ['packages/plugin-sdk', 'packages/api-client'];

const source = [
  '/** Says hello. */',
  'export function hello(): string {',
  "  return 'hello';",
  '}',
  '',
  '/**',
  ' * Says hi.',
  ' *',
  ' * @deprecated Use hello instead (since 1.3).',
  ' */',
  'export function hi(): string {',
  "  return 'hi';",
  '}',
  '',
].join('\n');

/** The compiler options `tsc -p tsconfig.build.json` builds the package in `folder` with. */
function buildOptions(folder: string): ts.CompilerOptions {
  const file = fileURLToPath(new URL(`../${folder}/tsconfig.build.json`, import.meta.url));
  const parsed = ts.getParsedCommandLineOfConfigFile(
    file,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (parsed === undefined) throw new Error(`${file} could not be read`);
  return parsed.options;
}

describe('a @deprecated doc tag', () => {
  it.each(packages)('reaches the declarations %s publishes', (folder) => {
    const options = buildOptions(folder);
    const { outputText } = ts.transpileDeclaration(source, {
      compilerOptions: options,
      fileName: 'deprecated.ts',
    });

    expect(options.declaration).toBe(true);
    expect(outputText).toContain(
      [
        ' *',
        ' * @deprecated Use hello instead (since 1.3).',
        ' */',
        'export declare function hi(): string;',
      ].join('\n'),
    );
  });
});
