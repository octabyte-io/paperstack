import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// Each test runs the real TypeScript check and esbuild on a small project, which takes seconds.
export default mergeConfig(baseVitestConfig, defineConfig({ test: { testTimeout: 60_000 } }));
