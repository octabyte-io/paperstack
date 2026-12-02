// `pnpm scaffold-check`'s click (playwright.scaffold-check.config.ts): on the `paperstack dev`
// stack of the freshly scaffolded plugin, the Dev Owner signs in, opens the document the check
// uploaded and clicks the plugin's "Say hello" toolbar button, which shows its answer as a toast.
import { expect, test } from '@playwright/test';
import { clickUntil } from './click-until';
import { besideTitle } from './plugins';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (pnpm scaffold-check does).`);
  return value;
}

test('the Dev Owner clicks the scaffolded plugin’s "Say hello" and sees its toast', async ({
  page,
}) => {
  const title = setting('SCAFFOLD_CHECK_TITLE');
  await page.goto('/sign-in');
  await page.getByRole('textbox', { name: 'Email' }).fill(setting('SCAFFOLD_CHECK_EMAIL'));
  await page.getByLabel('Password', { exact: true }).fill(setting('SCAFFOLD_CHECK_PASSWORD'));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');

  const row = page.locator('[data-document]').filter({ hasText: title });
  const panel = page.getByRole('dialog', { name: `Details for ${title}` });
  await clickUntil(besideTitle(row), panel);
  await panel.getByRole('button', { name: 'Say hello' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: setting('SCAFFOLD_CHECK_TOAST') }),
  ).toBeVisible();
});
