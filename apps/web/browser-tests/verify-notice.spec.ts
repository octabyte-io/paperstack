import { expect, test } from '@playwright/test';
import { owner } from './stack';
import { avatar, signInUnverifiedOwner, strip } from './verify';

test('without email set up, the owner sees the verify strip and pressing send points to setting up email', async ({
  page,
}) => {
  await signInUnverifiedOwner(page);

  await expect(strip(page, 'Verify your email address')).toContainText(
    `We'll send a link to ${owner.email}`,
  );
  await expect(avatar(page)).toHaveAccessibleName(
    `User menu for ${owner.name}: Verify your email address`,
  );
  await page.getByRole('button', { name: 'Send verify email' }).click();

  await expect(strip(page, "Email isn't set up yet")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send verify email' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Set up email' })).toHaveAttribute(
    'href',
    '/settings/email',
  );
});
