import { createEslintConfig } from '@paperstack/config/eslint';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';

export default defineConfig(
  createEslintConfig({ tsconfigRootDir: import.meta.dirname }),
  reactHooks.configs.flat.recommended,
);
