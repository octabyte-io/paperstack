// Shared ESLint drawer: strict, type-aware rules for every workspace.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

/**
 * Builds the ESLint config for one workspace.
 * @param {{ tsconfigRootDir: string }} options the workspace folder, usually `import.meta.dirname`
 */
export function createEslintConfig({ tsconfigRootDir }) {
  return defineConfig(
    // Generated files (`*.gen.d.ts`, `*.gen.ts`, from `pnpm api:types`) are checked by regenerating them instead.
    globalIgnores([
      'dist/',
      'dist-worker/',
      '.next/',
      'coverage/',
      '.turbo/',
      '**/*.gen.d.ts',
      '**/*.gen.ts',
    ]),
    js.configs.recommended,
    tseslint.configs.strictTypeChecked,
    {
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      rules: {
        'max-lines': ['error', { max: 500, skipBlankLines: true, skipComments: true }],
        // NestJS modules are empty classes carrying a decorator.
        '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      },
    },
  );
}
