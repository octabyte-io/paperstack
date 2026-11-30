import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// Components are tested as rendered in a browser-like page (jsdom), which is slow when every
// package's tests run at once, hence the longer timeout. The package's tsconfig leaves JSX for
// Next.js to compile (`preserve`), so the tests compile it themselves.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({
    oxc: { jsx: { runtime: 'automatic' } },
    test: { environment: 'jsdom', testTimeout: 20_000 },
  }),
);
