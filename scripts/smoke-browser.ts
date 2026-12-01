// The Playwright browser tests as `pnpm smoke` runs them (apps/web/playwright.config.ts), on its stack.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { rootDir } from './smoke-compose.ts';
import { type Viewer, webUrl } from './smoke-http.ts';
import { browserTestFiles, shareFiles } from './smoke-part.ts';

/** The organization's owner the browser tests sign in as. */
export interface Owner {
  email: string;
  password: string;
  ownerName: string;
  organizationName: string;
}

/**
 * The made-up IP (a documentation address) each browser run comes from, by its tag: web trusts
 * forwarded headers from the script's private address, so each run gets its own sign-in brake.
 */
const browserRunIps: Record<string, string> = {
  all: '203.0.113.80',
  '@email': '203.0.113.81',
  '@deactivate': '203.0.113.82',
};

/**
 * Runs the Playwright browser tests on the smoke stack, signing in as `owner`, and as `viewer` for
 * the Viewer's tests; throws when any fails. `tag` limits them to the tests with that tag (such as
 * `@email`), or leaves out the `@deactivate` one, which runs on its own last; `env` adds settings
 * (such as the Mailpit's address for the email flows). Each run comes from its own made-up IP
 * (`browserRunIps`).
 */
export async function runBrowserTests(
  owner: Owner,
  viewer: Viewer,
  { tag, env = {}, share }: { tag?: string; env?: Record<string, string>; share?: number } = {},
): Promise<void> {
  console.log(
    `\nRunning the browser tests${tag === undefined ? '' : ` (${tag})`}${share === undefined ? '' : ` (share ${String(share)})`} in Chromium`,
  );
  // Not spawnSync: while the tests run, web closes this script's idle keep-alive connections, and
  // a blocked event loop would not notice, so the next fetch would go out on a closed connection.
  const filter = [
    ...(tag === undefined ? ['--grep-invert', '@deactivate'] : ['--grep', tag]),
    ...(share === undefined
      ? []
      : shareFiles(browserTestFiles(), share).map((file) => `browser-tests/${file}`)),
  ];
  const tests = spawn('pnpm', ['--filter', '@paperstack/web', 'test:browser', ...filter], {
    cwd: rootDir,
    env: {
      ...process.env,
      BROWSER_TESTS_URL: webUrl,
      BROWSER_TESTS_EMAIL: owner.email,
      BROWSER_TESTS_PASSWORD: owner.password,
      BROWSER_TESTS_NAME: owner.ownerName,
      BROWSER_TESTS_ORGANIZATION: owner.organizationName,
      BROWSER_TESTS_VIEWER_EMAIL: viewer.email,
      BROWSER_TESTS_VIEWER_PASSWORD: viewer.password,
      BROWSER_TESTS_FORWARDED_FOR: browserRunIps[tag ?? 'all'] ?? '',
      ...env,
    },
    stdio: 'inherit',
  });
  const [status] = (await once(tests, 'exit')) as [number | null];
  if (status !== 0) {
    throw new Error(`the browser tests exited with ${String(status)}`);
  }
  console.log('ok - the browser tests pass');
}
