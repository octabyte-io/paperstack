import { expect, test } from '@playwright/test';
import { emailBox, owner } from './stack';

test('without email set up, "Forgot password?" says so and shows the server command', async ({
  page,
}) => {
  // On a stack whose email works the request is taken instead; this flow is for the no-email run.
  test.skip(
    process.env['BROWSER_TESTS_MAILPIT_URL'] !== undefined,
    'Runs only on a stack without email.',
  );
  await page.goto('/sign-in');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL('/forgot-password');
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();

  await emailBox(page).fill(owner.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();

  await expect(page.getByRole('heading', { name: "Email isn't set up here" })).toBeVisible();
  await expect(
    page.getByText('docker compose exec api paperstack reset-password <your email>'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page).toHaveURL('/sign-in');
});
