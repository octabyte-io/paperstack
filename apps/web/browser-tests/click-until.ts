// Clicking a button that opens something, on a page that may not have hydrated yet.
import { expect, type Locator } from '@playwright/test';

/**
 * Clicks `button` (with `options`, such as the right button) until `opened` shows: a click before
 * the page has hydrated does nothing yet.
 */
export async function clickUntil(
  button: Locator,
  opened: Locator,
  options?: Parameters<Locator['click']>[0],
): Promise<void> {
  await expect(async () => {
    await button.click(options);
    await expect(opened).toBeVisible({ timeout: 1000 });
  }).toPass();
}
