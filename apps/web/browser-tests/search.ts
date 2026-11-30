// Searching from the top bar's box, as the search browser tests do.
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Types `words` in the top bar's search box and presses Enter, until the results' address shows:
 * Enter before the page has hydrated only reloads it, which empties the box.
 */
export async function searchFor(page: Page, words: string): Promise<void> {
  const box = page.getByRole('searchbox', { name: 'Search documents' });
  await expect(async () => {
    await box.fill(words);
    await box.press('Enter');
    await expect(page).toHaveURL(`/search?q=${encodeURIComponent(words)}`, { timeout: 2000 });
  }).toPass();
}

/** The ids of the results listed, best first. */
export const resultIds = (page: Page) =>
  page
    .getByRole('list', { name: 'Results' })
    .locator('[data-document]')
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['document'] ?? ''));

/** The results page for `words`, opened afresh. */
const openResults = (page: Page, words: string) =>
  page.goto(`/search?q=${encodeURIComponent(words)}`);

/** The result for document `id` on the results page. */
const resultOf = (page: Page, id: string) =>
  page.getByRole('list', { name: 'Results' }).locator(`[data-document="${id}"]`);

/**
 * Opens the results for `words` again and again, for up to `timeout` milliseconds (the worker
 * reads a file's words in the background), until document `id` is among them; answers its result.
 */
export async function findsAfterReading(
  page: Page,
  words: string,
  id: string,
  timeout: number,
): Promise<Locator> {
  const result = resultOf(page, id);
  await expect(async () => {
    await openResults(page, words);
    await expect(result).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout });
  return result;
}

/** Expects the results for `words`, once loaded, to leave document `id` out. */
export async function leavesOut(page: Page, words: string, id: string): Promise<void> {
  await openResults(page, words);
  const loaded = page
    .getByRole('list', { name: 'Results' })
    .or(page.getByText('No documents match these search words.'));
  await expect(loaded).toBeVisible();
  await expect(resultOf(page, id)).toHaveCount(0);
}
