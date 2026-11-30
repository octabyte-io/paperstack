import { baseVitestConfig } from '@paperstack/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

// Besides the behaviour tests, `*.test-d.ts` files are type tests: Vitest runs them through the
// TypeScript checker, so `expectTypeOf` and `// @ts-expect-error` fail the run when the types are wrong.
// Each worker loads the SDK's modules once for all its test files, not again for each file.
export default mergeConfig(
  baseVitestConfig,
  defineConfig({
    test: { isolate: false, typecheck: { enabled: true, include: ['src/**/*.test-d.ts'] } },
  }),
);
