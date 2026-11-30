import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// Each worker loads the plugin's modules once for all its test files, not again for each file (a third
// faster); no test file mocks a module.
export default mergeConfig(baseVitestConfig, defineConfig({ test: { isolate: false } }));
