import { defineConfig } from 'vitest/config';

// The config drawer's only tests: its shared test helpers, next to them.
export default defineConfig({ test: { include: ['*.test.js'], passWithNoTests: false } });
