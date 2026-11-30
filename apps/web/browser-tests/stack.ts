// The sign-in details the browser tests use: the owner made at setup on the stack under test, and a
// Viewer who joined it through an invite. `pnpm smoke` passes its own; point the tests at your stack
// with the same settings (see playwright.config.ts).
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} to run the browser tests (see playwright.config.ts).`);
  return value;
}

export const owner = {
  email: setting('BROWSER_TESTS_EMAIL'),
  password: setting('BROWSER_TESTS_PASSWORD'),
  name: setting('BROWSER_TESTS_NAME'),
  organizationName: setting('BROWSER_TESTS_ORGANIZATION'),
};

export const viewer = {
  email: setting('BROWSER_TESTS_VIEWER_EMAIL'),
  password: setting('BROWSER_TESTS_VIEWER_PASSWORD'),
};

/** A link in the sidebar, by its exact name. */
export const sidebarLink = (page: Page, name: string) =>
  page.getByRole('complementary').getByRole('link', { name, exact: true });

export const emailBox = (page: Page) => page.getByRole('textbox', { name: 'Email' });
export const passwordBox = (page: Page) => page.getByLabel('Password', { exact: true });

/** Fills the sign-in form already open with `person`'s email and password (the owner's by default), and sends it. */
export async function signIn(
  page: Page,
  person: { email: string; password: string } = owner,
): Promise<void> {
  await emailBox(page).fill(person.email);
  await passwordBox(page).fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;

/** The cookies of the last sign-in by email, kept for the worker's later files. */
const signedIn = new Map<string, Cookies>();

/**
 * Signs `person` (the owner by default) in once for the whole file, and starts each test on `/`
 * with that sign-in. The api lets only so many sign-ins through from one address in 15 minutes,
 * and every browser test comes from the same one, so files with many tests share one sign-in, and
 * a later file in the same worker reuses it while it still works (a test may sign out or end it).
 */
export function signInOncePerFile(person: { email: string; password: string } = owner): void {
  let cookies: Cookies = [];
  test.beforeAll(async ({ browser }, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const kept = signedIn.get(person.email);
    if (kept) {
      await context.addCookies(kept);
      if ((await context.request.get('/api/v1/me')).ok()) {
        cookies = kept;
        await context.close();
        return;
      }
      await context.clearCookies();
    }
    const page = await context.newPage();
    await page.goto('/sign-in');
    await signIn(page, person);
    await expect(page).toHaveURL('/');
    cookies = await context.cookies();
    signedIn.set(person.email, cookies);
    await context.close();
  });
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies(cookies);
    await page.goto('/');
    await expect(page).toHaveURL('/');
  });
}
