import { realPdf } from '@paperstack/config/test-files';
import { expect, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), on freshly uploaded files of its own.

signInOncePerFile();

test('"Too many uploads" pauses the upload line, counts down, and it carries on by itself', async ({
  page,
}) => {
  const files = ['Paused receipt', 'Paused letter'].map((title) => ({
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(2048),
  }));
  // The flood limit refuses the first upload (the smoke install has no low limits to reach).
  let posts = 0;
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts += 1;
    if (posts > 1) return route.continue();
    return route.fulfill({
      status: 429,
      headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '3' },
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Too Many Requests',
        status: 429,
        code: 'rate_limited',
        detail: 'Too many requests. Wait a moment and try again.',
      }),
    });
  });

  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), files);

  const panel = page.getByRole('region', { name: 'Uploads' });
  const paused = panel.locator('[data-upload-paused]');
  await expect(paused).toHaveText(
    /^Paused: too many uploads at once\. Continuing in (3|2) seconds$/,
  );
  await expect(paused).toHaveText('Paused: too many uploads at once. Continuing in 1 second');
  await expect(panel.locator('[data-upload="failed"]')).toHaveCount(0);

  for (const { name } of files) {
    await expect(
      page.locator('[data-document]').filter({ hasText: name.replace('.pdf', '') }),
    ).toBeVisible();
  }
  await expect(paused).toHaveCount(0);
  expect(posts).toBe(3);
});
