import { expect, test } from '@playwright/test';
import { copiedInviteLink, joinWithLink } from './join';
import { signIn } from './stack';

// Runs last (files run in name order): after the upload tests, so the owner's "Smoke survey" is
// there for the new teammate to see. The stack has no email set up, so the panel says so and the
// owner copies the link it makes.

test('the owner invites someone and copies the link; they join and land on the team’s documents', async ({
  page,
  browser,
}) => {
  // A new address each run, so the test can run again on the same stack.
  const teammate = { email: `teammate-${String(Date.now())}@example.com`, name: 'Tess Mate' };
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page).toHaveURL('/');
  // No email here: the panel says so and makes a link to share straight away.
  const link = await copiedInviteLink(page, teammate.email);

  const { them, theirs } = await joinWithLink(browser, link, teammate);
  await expect(them.locator('[data-document]').filter({ hasText: 'Smoke survey' })).toBeVisible();

  await them.getByRole('button', { name: /^User menu for / }).click();
  await them.getByRole('button', { name: 'Sign out' }).click();
  await expect(them).toHaveURL('/sign-in?signed-out=1');
  await theirs.close();

  // The link worked once.
  await page.goto(link);
  await expect(page.getByText('This invite link no longer works')).toBeVisible();
});
