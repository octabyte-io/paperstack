import { expect, test } from '@playwright/test';
import { signIn } from './stack';

const firefoxOnLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

// "Sign out all other browsers" stays covered by the api tests only: on the shared stack it would
// end the other browser tests' sessions.
test('the owner signs another browser out from Profile, and that browser has to sign in again', async ({
  browser,
}) => {
  const other = await browser.newContext({ userAgent: firefoxOnLinux });
  const here = await browser.newContext();
  try {
    const otherPage = await other.newPage();
    await otherPage.goto('/sign-in');
    await signIn(otherPage);
    await expect(otherPage).toHaveURL('/');
    // That browser's own session, so the test finds its row even on a stack with older ones.
    const otherSessions = (await (await other.request.get('/api/v1/sessions')).json()) as {
      items: { id: string; current: boolean }[];
    };
    const otherId = otherSessions.items.find((session) => session.current)?.id ?? '';

    const page = await here.newPage();
    await page.goto('/sign-in');
    await signIn(page);
    await expect(page).toHaveURL('/');

    const profileLink = page.getByRole('link', { name: 'Profile' });
    // A click before the page has hydrated doesn't open the menu yet, so try again until it does.
    await expect(async () => {
      await page.getByRole('button', { name: /^User menu for / }).click();
      await expect(profileLink).toBeVisible({ timeout: 1000 });
    }).toPass();
    await profileLink.click();
    await expect(page).toHaveURL('/profile');

    const rows = page.getByRole('table', { name: "Browsers you're signed in on" }).getByRole('row');
    // The header row comes first, then this browser.
    await expect(rows.nth(1)).toContainText('This browser');
    const firefoxRow = rows.and(page.locator(`[data-session="${otherId}"]`));
    await expect(firefoxRow).toContainText('Firefox on Linux');

    await firefoxRow.getByRole('button', { name: 'Sign out Firefox on Linux' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Sign out Firefox on Linux?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Sign out' }).click();

    await expect(firefoxRow).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: 'Signed out Firefox on Linux' }),
    ).toBeVisible();

    await otherPage.goto('/');
    await expect(otherPage).toHaveURL('/sign-in?expired=1');

    // This browser is still signed in.
    await page.reload();
    await expect(page).toHaveURL('/profile');
  } finally {
    await other.close();
    await here.close();
  }
});
