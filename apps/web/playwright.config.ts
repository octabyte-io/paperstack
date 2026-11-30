// Browser tests on a real running stack (Chromium only). `pnpm smoke` runs them on its freshly built stack;
// to run them on your own stack, sign-in ready (setup done), with no documents yet and a Viewer who
// joined through an invite, from apps/web:
//   BROWSER_TESTS_URL=http://localhost:3000 BROWSER_TESTS_EMAIL=… BROWSER_TESTS_PASSWORD=… \
//   BROWSER_TESTS_NAME=… BROWSER_TESTS_ORGANIZATION=… \
//   BROWSER_TESTS_VIEWER_EMAIL=… BROWSER_TESTS_VIEWER_PASSWORD=… pnpm test:browser
// The email flows (tagged `@email`: verifying the owner's email, sending a test email, resetting a
// forgotten password, inviting by email, the access tokens demo) are skipped unless BROWSER_TESTS_MAILPIT_URL names the
// Mailpit (for example http://localhost:8025) that the stack's email goes to; run only them with
// `pnpm test:browser --grep @email`.
// The `@deactivate` flow deactivates the Viewer and reactivates them; `pnpm smoke` runs it on its own,
// last (`--grep @deactivate`), and leaves it out of its other runs (`--grep-invert @deactivate`).
// They live in `browser-tests/` as `*.spec.ts`, outside Vitest's `src/**/*.test.ts`, so `pnpm check` never runs them.
import { defineConfig, devices } from '@playwright/test';

const verifyFlow = 'verify-email.spec.ts';

// `pnpm smoke` gives each browser run its own made-up IP, sent as `X-Forwarded-For` (the stack trusts
// it from the smoke machine), so the sign-ins of earlier runs never use up this run's sign-in brake.
const forwardedFor = process.env['BROWSER_TESTS_FORWARDED_FOR'];

export default defineConfig({
  testDir: 'browser-tests',
  outputDir: '.browser-tests/results',
  // The flows share one stack and sign the owner in and out, so they run one by one: the verify
  // email flow first (see `projects`), then the rest in file order.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: 'list',
  use: {
    baseURL: process.env['BROWSER_TESTS_URL'] ?? 'http://127.0.0.1:3999',
    trace: 'retain-on-failure',
    ...(forwardedFor ? { extraHTTPHeaders: { 'x-forwarded-for': forwardedFor } } : {}),
    // Chromium names downloads through the system locale: without a UTF-8 one (a bare CI shell or
    // container has none), a name like "Résumé – 東京.pdf" is saved as "download".
    launchOptions: { env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } },
  },
  projects: [
    // The verify flow runs first, on purpose rather than by file name: the owner must not be verified
    // yet, and resetting a password (in a later flow) verifies them. Playwright runs this project
    // whole even under `--grep`, so it holds only the email-tagged verify flow.
    { name: 'verify-email', testMatch: verifyFlow, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testIgnore: verifyFlow,
      dependencies: ['verify-email'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
