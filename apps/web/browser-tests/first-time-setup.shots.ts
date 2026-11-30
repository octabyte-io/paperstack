// The User guide's picture of First-time setup (playwright.guide-shots.config.ts): the setup page
// of the fresh install, its form filled in as Sara would, with a made-up setup code.
import { test } from '@playwright/test';
import { photograph } from './guide-shots';
import { sara } from './guide-sample-data';

test('the setup form', async ({ page }) => {
  await photograph(page, { page: 'first-time-setup', name: 'setup-form' }, async () => {
    await page.goto('/setup');
    await page.getByLabel('Setup code').fill('7KQM-4XPR');
    await page.getByLabel('Organization name').fill(sara.organizationName);
    await page.getByLabel('Your name').fill(sara.ownerName);
    await page.getByLabel('Email').fill(sara.email);
    await page.getByLabel('Password', { exact: true }).fill(sara.password);
  });
});
