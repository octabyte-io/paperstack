// `pnpm guide-shots`' sample data (playwright.guide-shots.config.ts): finishes setup with the code
// the install logged, signs Sara in once, puts the verify-email reminder off with "Remind me
// later", makes the sample data, and keeps her sign-in for the pictures after it.
import { expect, test } from '@playwright/test';
import { saraSignIn } from './guide-shots';
import { makeSampleData, sara } from './guide-sample-data';

test('Northwind Dental with its sample data', async ({ page, baseURL }) => {
  const setupCode = process.env['GUIDE_SHOTS_SETUP_CODE'];
  if (!setupCode) throw new Error('Set GUIDE_SHOTS_SETUP_CODE (scripts/guide-shots.ts does).');
  const setup = await page.request.post('/api/v1/setup', { data: { ...sara, setupCode } });
  expect(setup.status()).toBe(201);
  await page.goto('/sign-in');
  await page.getByRole('textbox', { name: 'Email' }).fill(sara.email);
  await page.getByLabel('Password', { exact: true }).fill(sara.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
  await page.getByRole('button', { name: 'Remind me later' }).click();
  await makeSampleData(page.request, baseURL ?? '');
  await page.context().storageState({ path: saraSignIn });
});
