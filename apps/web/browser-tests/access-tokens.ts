// Making an access token on the Profile, the way a person does: shared by the browser tests that need
// a real token, such as the access tokens demo and the API docs page's "try it".
import { expect, type Page } from '@playwright/test';

/** What to make: its name, the scopes ticked, the expiry chip (such as "30 days") and the password. */
export interface TokenToMake {
  name: string;
  scopes: readonly string[];
  expiry: string;
  password: string;
}

/**
 * On `page`'s Profile, makes the access token `wanted` through Make token: fills the name, ticks the
 * scopes, picks the expiry, re-types the password, copies the token on the copy-once screen and
 * presses Done. Answers the token, as the clipboard got it.
 */
export async function makeAccessToken(page: Page, wanted: TokenToMake): Promise<string> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/profile');
  const making = page.getByRole('dialog', { name: 'Make an access token' });
  // A click before the page has hydrated doesn't open the pop-up yet, so try again until it does.
  await expect(async () => {
    await page.getByRole('button', { name: 'Make token' }).click();
    await expect(making).toBeVisible({ timeout: 1000 });
  }).toPass();

  await making.getByRole('textbox', { name: 'Name' }).fill(wanted.name);
  for (const scope of wanted.scopes) {
    await making.getByRole('checkbox', { name: new RegExp(`^${scope}\\b`) }).check();
  }
  await making.getByRole('radio', { name: wanted.expiry, exact: true }).click();
  await making.getByLabel('Current password', { exact: true }).fill(wanted.password);
  await making.getByRole('button', { name: 'Make token' }).click();

  const copyOnce = page.getByRole('dialog', { name: 'Copy your access token' });
  await expect(copyOnce.getByText('You’ll only see this token once')).toBeVisible();
  const done = copyOnce.getByRole('button', { name: 'Done' });
  await expect(done).toBeDisabled();
  await copyOnce.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(copyOnce.getByRole('button', { name: 'Copied' })).toBeVisible();
  const token = await page.evaluate(() => navigator.clipboard.readText());
  expect(token).toMatch(/^pst_[0-9A-Za-z]{49}$/);
  await expect(copyOnce.getByText(token, { exact: true })).toBeVisible();
  await done.click();
  await expect(copyOnce).toBeHidden();
  return token;
}
