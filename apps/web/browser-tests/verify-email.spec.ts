import { expect, test } from '@playwright/test';
import { latestEmailTo, linkInNewEmail, mailpitUrl, noMailpit } from './mailpit';
import { owner } from './stack';
import { avatar, signInUnverifiedOwner, strip } from './verify';

// Runs before every other browser test (its own Playwright project, which the others depend on; see
// playwright.config.ts): resetting a password, in a later flow, verifies the owner too. Playwright
// runs a project the others depend on whole, even under `--grep`, so this file holds only the
// email-tagged flow; the first run's check (email not set up) is in verify-notice.spec.ts.

test(
  'the owner sends a verify email, opens its link and verifies; the notice goes away',
  { tag: '@email' },
  async ({ page }) => {
    test.skip(mailpitUrl === undefined, noMailpit);
    await signInUnverifiedOwner(page);

    await expect(strip(page, 'Verify your email address')).toBeVisible();
    const before = (await latestEmailTo(owner.email))?.ID;
    await page.getByRole('button', { name: 'Send verify email' }).click();
    await expect(strip(page, 'Check your inbox')).toContainText(
      `We sent a verify link to ${owner.email}.`,
    );
    const link = await linkInNewEmail(owner.email, {
      after: before,
      subject: 'Verify your email for PaperStack',
      path: '/verify-email',
    });

    const response = await page.goto(link);
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page.getByRole('heading', { name: 'Verify your email address' })).toBeVisible();
    await page.getByRole('button', { name: 'Verify email address' }).click();
    await expect(page.getByRole('heading', { name: 'Your email is verified.' })).toBeVisible();

    await page.getByRole('link', { name: 'Go to PaperStack' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText(owner.organizationName, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send verify email' })).toHaveCount(0);
    await expect(avatar(page)).toHaveAccessibleName(`User menu for ${owner.name}`);
    await expect(page.locator('[data-attention-dot]')).toHaveCount(0);

    // The link works once: pressed again, the page says the signed-in owner is already verified.
    await page.goto(link);
    await page.getByRole('button', { name: 'Verify email address' }).click();
    await expect(
      page.getByRole('heading', { name: 'Your email is already verified' }),
    ).toBeVisible();
  },
);
