import { createEslintConfig } from '@paperstack/config/eslint';

export default [
  ...createEslintConfig({ tsconfigRootDir: import.meta.dirname }),
  // Every plugin hook is async, as the SDK asks, even one that waits for nothing.
  { rules: { '@typescript-eslint/require-await': 'off' } },
];
