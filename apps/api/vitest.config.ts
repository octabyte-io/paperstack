import { baseVitestConfig } from '@paperstack/config/vitest';
import swc from 'unplugin-swc';
import { defineConfig, mergeConfig } from 'vitest/config';

// SWC compiles the tests so NestJS decorators keep their type metadata (esbuild drops it).
// Tests boot real apis on real databases, which outlasts Vitest's default timeouts.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({
    plugins: [swc.vite({ module: { type: 'es6' } })],
    // Each test api keeps its files in a folder under one temp folder the global setup makes and removes,
    // its rows in its own database on the one Postgres container the run shares, and its queue keys
    // under a prefix of its own on the one Valkey container.
    test: {
      // Each worker loads the api's modules once for all its test files, not again for each file: about
      // a third of the run's time. The files share nothing else (each has its own database, folders and
      // queue prefix), and none mocks a module. GitHub Actions (CI=true) keeps one per file: on its 4-CPU
      // runners, two timing-sensitive files failed in a shared worker that pass on their own.
      isolate: process.env.CI !== 'true',
      hookTimeout: 60_000,
      testTimeout: 30_000,
      globalSetup: [
        'src/testing/storage-folders.ts',
        'src/testing/postgres.ts',
        'src/testing/valkey.ts',
      ],
    },
  }),
);
