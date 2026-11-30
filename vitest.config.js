import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// The root's own tests cover the release and smoke scripts in scripts/, and the install's compose.yaml.
// Each release test runs git and node several times, so it gets the same room as web's tests on a busy machine.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({ test: { include: ['scripts/**/*.test.ts'], testTimeout: 20_000 } }),
);
