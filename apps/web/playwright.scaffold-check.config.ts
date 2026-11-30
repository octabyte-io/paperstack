// The one browser step of `pnpm scaffold-check` (scripts/scaffold-check-dev.ts): on the stack
// `paperstack dev` runs for the scaffolded plugin, the Dev Owner clicks its "Say hello" button.
// Kept apart from playwright.config.ts, whose flows need the smoke stack's people and data; the
// script passes the stack's address, the login, the document and the toast in SCAFFOLD_CHECK_*.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'browser-tests',
  testMatch: 'say-hello.scaffold-check.ts',
  outputDir: '.browser-tests/scaffold-check-results',
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  use: {
    baseURL: process.env['SCAFFOLD_CHECK_URL'],
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
