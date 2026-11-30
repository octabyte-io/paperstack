import { fileURLToPath } from 'node:url';
import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// The tests start the built web server as a child process, so `next build` runs first (turbo `test` depends on `build`).
// `@/` points at `src`, as in tsconfig, so code the tests reach imports the same way as the app.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({
    // Next keeps JSX as written (tsconfig `jsx: preserve`); component tests render it with React's own runtime.
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    test: { testTimeout: 20_000, hookTimeout: 60_000 },
  }),
);
