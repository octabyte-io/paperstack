import { createEslintConfig } from '@paperstack/config/eslint';

export default [
  // The frozen built Hello is kept exactly as `paperstack build` wrote it (frozen/README.md).
  { ignores: ['frozen/build/'] },
  ...createEslintConfig({ tsconfigRootDir: import.meta.dirname }),
  // Every plugin hook is async, as the SDK asks, even one that waits for nothing.
  { rules: { '@typescript-eslint/require-await': 'off' } },
];
