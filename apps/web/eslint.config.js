import nextPlugin from '@next/eslint-plugin-next';
import { createEslintConfig } from '@paperstack/config/eslint';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';

export default defineConfig(
  createEslintConfig({ tsconfigRootDir: import.meta.dirname }),
  nextPlugin.configs['core-web-vitals'],
  reactHooks.configs.flat.recommended,
  // The pre-commit hook lints from the repo root; tell the Next.js rules where the app lives.
  { settings: { next: { rootDir: import.meta.dirname } } },
);
