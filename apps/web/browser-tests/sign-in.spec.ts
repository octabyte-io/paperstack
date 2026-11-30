import { expect, test } from '@playwright/test';
import { emailBox, owner, passwordBox, signIn } from './stack';

test('the owner signs in, stays signed in on reload and signs out from the avatar menu', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL('/sign-in');

  await signIn(page);
  await expect(page).toHaveURL('/');
  await expect(page.getByText(owner.organizationName, { exact: true })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL('/');
  await expect(page.getByText(owner.organizationName, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^User menu for / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in?signed-out=1');
  await expect(page.getByText("You're signed out")).toBeVisible();

  await page.goto('/');
  await expect(page).toHaveURL('/sign-in');
});

test('a wrong password shows the red banner and stays on the sign-in page', async ({ page }) => {
  await page.goto('/sign-in');
  await signIn(page, { ...owner, password: `${owner.password} but wrong` });

  // The red (danger) banner is an `alert`; Next's empty route announcer is one too.
  await expect(
    page.getByRole('alert').filter({ hasText: 'Email or password is wrong' }),
  ).toBeVisible();
  await expect(page).toHaveURL('/sign-in');
  await expect(emailBox(page)).toHaveValue(owner.email);
});

test('an email in the address fills the email box and puts the cursor in the password box', async ({
  page,
}) => {
  await page.goto(`/sign-in?email=${encodeURIComponent(owner.email)}`);

  await expect(emailBox(page)).toHaveValue(owner.email);
  await expect(passwordBox(page)).toBeFocused();
});
