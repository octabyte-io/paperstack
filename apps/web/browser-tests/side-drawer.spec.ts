import { expect, test } from '@playwright/test';

// A phone-sized window, where the sidebar hides behind the ☰ button.
test.use({ viewport: { width: 390, height: 844 } });

test('on a phone the ☰ button opens the sidebar as a drawer; Escape and the close button shut it', async ({
  page,
}) => {
  // The public status page sits in the same app frame, so no sign-in is needed.
  await page.goto('/status');
  const drawer = page.getByRole('dialog');
  const open = page.getByRole('button', { name: 'Open the menu' });

  await open.click();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Documents')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await open.click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'Close the menu' }).click();
  await expect(drawer).toBeHidden();
});
