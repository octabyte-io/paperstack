import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { owner, signIn } from './stack';

// A valid 1×1 PNG, small enough to write out here rather than check in an image file.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** The frame's top-left corner: the organization's logo or letter tile, and its name. */
const corner = (page: Page) =>
  page.getByRole('banner').getByRole('link').filter({ hasText: owner.organizationName }).first();

test('the owner uploads a logo from Settings, sees it in the frame, then removes it', async ({
  page,
}) => {
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page).toHaveURL('/');

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL('/settings/organization');
  await expect(corner(page).locator('img')).toHaveCount(0);

  await chooseFiles(page.getByRole('button', { name: 'Upload' }), {
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect(page.getByText('Not saved')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByText('Organization settings saved')).toBeVisible();
  await expect(page.getByText('Not saved')).toHaveCount(0);
  await expect(corner(page).locator('img')).toHaveAttribute(
    'src',
    /^\/api\/v1\/organization\/logo\/[0-9a-f-]{36}$/,
  );
  await expect(corner(page)).toContainText(owner.organizationName);

  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Not saved')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByRole('button', { name: 'Upload' })).toBeVisible();
  await expect(corner(page).locator('img')).toHaveCount(0);
  await expect(corner(page)).toContainText(
    `${owner.organizationName.trim().charAt(0).toUpperCase()}${owner.organizationName}`,
  );
});
