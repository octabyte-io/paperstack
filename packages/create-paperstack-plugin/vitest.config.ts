import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// The template test runs the real TypeScript check on a scaffolded project, which takes seconds.
export default mergeConfig(baseVitestConfig, defineConfig({ test: { testTimeout: 60_000 } }));
