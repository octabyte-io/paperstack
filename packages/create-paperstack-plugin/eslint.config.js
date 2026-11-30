import { createEslintConfig } from '@paperstack/config/eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

// The starter project's own files are checked by the template test, with the starter's tsconfig.
export default defineConfig(
  createEslintConfig({ tsconfigRootDir: import.meta.dirname }),
  globalIgnores(['template/']),
);
