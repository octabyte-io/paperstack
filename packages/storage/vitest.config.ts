import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// The S3 tests start a Garage container, which outlasts Vitest's default timeouts.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({ test: { hookTimeout: 60_000, testTimeout: 30_000 } }),
);
