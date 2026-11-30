// Shared Vitest drawer. Tests sit next to the code they test.
import { defineConfig } from 'vitest/config';

export const baseVitestConfig = defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    passWithNoTests: false,
  },
});
