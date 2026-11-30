import { expect, type Page, test } from '@playwright/test';
import { owner, signIn } from './stack';

/** Opens the change-password panel from the avatar menu: the panel. */
async function openChangePassword(page: Page) {
  const entry = page.getByRole('button', { name: 'Change password' });
  // A click before the page has hydrated doesn't open the menu yet, so try again until it does.
  await expect(async () => {
    await page.getByRole('button', { name: /^User menu for / }).click();
    await expect(entry).toBeVisible({ timeout: 1000 });
  }).toPass();
  await entry.click();
  const panel = page.getByRole('dialog', { name: 'Change password' });
  await expect(panel).toBeVisible();
  return panel;
}

const changedToast = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'Password changed. Other devices were signed out.' });

/** Changes the owner's password from `current` to `next` in the panel, and waits for the toast. */
async function changePassword(page: Page, current: string, next: string): Promise<void> {
  const panel = await openChangePassword(page);
  await panel.getByLabel('Current password', { exact: true }).fill(current);
  await panel.getByLabel('New password', { exact: true }).fill(next);
  await panel.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(changedToast(page)).toBeVisible();
}

test('the owner changes their password from the avatar menu, then puts it back', async ({
  page,
}) => {
  const newPassword = `a brand new sentence ${String(Date.now())}`;
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page).toHaveURL('/');

  const panel = await openChangePassword(page);
  await panel.getByLabel('Current password', { exact: true }).fill(`${owner.password} but wrong`);
  const newPasswordBox = panel.getByLabel('New password', { exact: true });
  await newPasswordBox.fill(owner.password);
  await expect(
    panel.getByRole('list', { name: 'Password rules' }).getByRole('listitem'),
  ).toHaveText([
    'At least 12 characters: done',
    'Not your email: done',
    'Different from your current one: done',
  ]);
  await newPasswordBox.fill(newPassword);
  await panel.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(panel.getByText('Your current password is incorrect.')).toBeVisible();

  await panel.getByLabel('Current password', { exact: true }).fill(owner.password);
  await panel.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(changedToast(page)).toBeVisible();

  // Still signed in, on the fresh session.
  await page.reload();
  await expect(page).toHaveURL('/');

  await page.getByRole('button', { name: /^User menu for / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in?signed-out=1');
  await signIn(page, { email: owner.email, password: newPassword });
  await expect(page).toHaveURL('/');

  // Put the owner's original password back, for the tests and smoke steps that follow.
  await changePassword(page, newPassword, owner.password);
});
