// What the browser tests share on the Team page: opening someone's details and deactivating them.
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * On the Team page, opens the details of the person with `email` and deactivates them, checking
 * their row then says so. Answers their row and the open details panel.
 */
export async function deactivateOnTeamPage(
  page: Page,
  email: string,
): Promise<{ row: Locator; panel: Locator }> {
  await page.goto('/team');
  const row = page.getByRole('row').filter({ hasText: email });
  const panel = page.getByRole('dialog', { name: /^Details for / });
  // A click before the page has hydrated doesn't open the panel yet, so try again until it does.
  await expect(async () => {
    await row.getByText(email).click();
    await expect(panel).toBeVisible({ timeout: 1000 });
  }).toPass();

  await panel.getByRole('button', { name: 'Deactivate…' }).click();
  await expect(panel.getByText("They're signed out at once, on every device.")).toBeVisible();
  await panel.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await expect(panel.getByText(/ is deactivated$/)).toBeVisible();
  await expect(row).toHaveAttribute('data-deactivated', '');
  await expect(row.getByText('Deactivated', { exact: true })).toBeVisible();
  return { row, panel };
}
