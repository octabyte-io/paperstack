import { expect, type Page, test } from '@playwright/test';
import packageJson from '../package.json' with { type: 'json' };
import { signInOncePerFile } from './stack';

signInOncePerFile();

/** Opens About PaperStack from the avatar menu: the panel. */
async function openAbout(page: Page) {
  const entry = page.getByRole('button', { name: 'About PaperStack' });
  // A click before the page has hydrated doesn't open the menu yet, so try again until it does.
  await expect(async () => {
    await page.getByRole('button', { name: /^User menu for / }).click();
    await expect(entry).toBeVisible({ timeout: 1000 });
  }).toPass();
  await entry.click();
  const panel = page.getByRole('dialog', { name: 'About PaperStack' });
  await expect(panel).toBeVisible();
  return panel;
}

test('the owner opens About PaperStack from the avatar menu and follows its two license links', async ({
  page,
}) => {
  const panel = await openAbout(page);
  await expect(panel.getByText(`PaperStack v${packageJson.version}`)).toBeVisible();
  await expect(
    panel.getByText(
      'Source-available under FSL-1.1-ALv2 · each release becomes Apache-2.0 two years later',
    ),
  ).toBeVisible();
  await expect(panel.getByText('Copyright 2026 OctaByte')).toBeVisible();

  // It floats in from the right, beside the page rather than over all of it.
  const box = await panel.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box).not.toBeNull();
  expect(width - ((box?.x ?? 0) + (box?.width ?? 0))).toBeLessThan(24);
  expect(box?.x ?? 0).toBeGreaterThan(width / 2);

  await panel.getByRole('link', { name: 'License', exact: true }).click();
  await expect(page).toHaveURL('/licenses');
  await expect(page.getByRole('heading', { name: 'Licenses', level: 1 })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL('/');
  await (await openAbout(page)).getByRole('link', { name: 'Open-source software used' }).click();
  await expect(page).toHaveURL('/licenses#third-party');
  await expect(page.getByRole('heading', { name: 'Open-source software used' })).toBeInViewport();
});
