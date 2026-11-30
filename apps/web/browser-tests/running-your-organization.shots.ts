// The User guide's pictures of the "Running your organization" pages (playwright.guide-shots.config.ts),
// each taken as Sara, the Owner, on the sample data: the whole window.
import { expect, test } from '@playwright/test';
import { photograph } from './guide-shots';

test('Team: the team list', async ({ page }) => {
  await photograph(page, { page: 'team', name: 'team-list' }, async () => {
    await page.goto('/team');
    await expect(page.getByText('Maya Lopez')).toBeVisible();
  });
});

test('Plugins: the plugins list', async ({ page }) => {
  await photograph(page, { page: 'plugins', name: 'plugins-list' }, async () => {
    await page.goto('/settings/plugins');
    await expect(page.locator('[data-plugin="ocr"]')).toBeVisible();
  });
});

test('Audit log: the list of entries', async ({ page }) => {
  await photograph(page, { page: 'audit-log', name: 'audit-log' }, async () => {
    await page.goto('/settings/audit-log');
    await page.getByRole('table', { name: 'Audit log' }).locator('[data-entry]').first().waitFor();
  });
});
