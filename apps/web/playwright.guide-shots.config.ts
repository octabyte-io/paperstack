// `pnpm guide-shots`'s picture run (scripts/guide-shots.ts), on the fresh install it starts: first
// the setup page, then the sample data (setup as "Northwind Dental" with Sara as Owner, folders,
// documents and teammates), then every other picture. Kept apart from playwright.config.ts: its
// `*.shots.ts` files make pictures, they test nothing, and neither `pnpm check` nor `pnpm smoke`
// runs them. The script passes the install's address and setup code in GUIDE_SHOTS_*.
// A steady window, so two runs give the same pictures: 1280×800 at 1x, en-US in a fixed time zone.
import { defineConfig, devices } from '@playwright/test';
import { saraSignIn } from './browser-tests/guide-shots';

const setupPage = 'first-time-setup.shots.ts';

export default defineConfig({
  testDir: 'browser-tests',
  outputDir: '.browser-tests/guide-shots-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  timeout: 180_000,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['GUIDE_SHOTS_URL'],
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
    // Another Chromium than Playwright's own, where that one isn't installed.
    launchOptions: { executablePath: process.env['GUIDE_SHOTS_CHROMIUM'] || undefined },
  },
  projects: [
    { name: 'setup page', testMatch: setupPage },
    { name: 'sample data', testMatch: 'guide-sample-data.setup.ts', dependencies: ['setup page'] },
    {
      name: 'pictures',
      testMatch: '*.shots.ts',
      testIgnore: setupPage,
      dependencies: ['sample data'],
      use: { storageState: saraSignIn },
    },
  ],
});
