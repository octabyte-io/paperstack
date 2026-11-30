// The tools of `pnpm guide-shots`'s picture run (playwright.guide-shots.config.ts): a steady screen,
// fixed dates, the hold that keeps uploads on screen without saving them, and saving a picture in
// light and dark where its User guide page names it.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import sharp from 'sharp';

/** Where the sample data run keeps Sara's sign-in for the picture runs after it. */
export const saraSignIn = fileURLToPath(
  new URL('../.browser-tests/guide-shots-sara.json', import.meta.url),
);

/** The User guide's images folder: one folder per page, `<name>.light.png` and `.dark.png`. */
const imagesFolder = fileURLToPath(new URL('../../../docs/guide/user/images', import.meta.url));

/** No animations, transitions or blinking cursor, so two runs give the same pixels. */
const stillCss =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';

/**
 * The made-up dates every past date on screen gets, by how new it is, newest first, so the order
 * still reads right (the server's clock can't be fixed); the last one is given to any older ones.
 * Dates still to come (such as when an invite expires) get the later ones, soonest first.
 */
const fixedDates = {
  past: [
    'Today, 9:41 AM',
    'Today, 9:12 AM',
    'Yesterday, 4:21 PM',
    'Mar 9',
    'Mar 6',
    'Mar 3',
    'Mar 2',
  ],
  future: ['Mar 19', 'Mar 26', 'Apr 11'],
};

/**
 * Replaces what changes from run to run: each date with its fixed label, month headings with
 * "March 2026", and the IP addresses requests came from (the install's network) with one made up.
 */
async function fixChangingTexts(page: Page): Promise<void> {
  await page.evaluate(({ past, future }) => {
    const times = [...document.querySelectorAll('time')];
    const now = new Date().toISOString();
    const moments = [...new Set(times.map((time) => time.dateTime))].sort();
    const newest = moments.filter((moment) => moment <= now).reverse();
    const soonest = moments.filter((moment) => moment > now);
    for (const time of times) {
      const [labels, order] = time.dateTime > now ? [future, soonest] : [past, newest];
      time.textContent = labels[Math.min(order.indexOf(time.dateTime), labels.length - 1)] ?? '';
      time.removeAttribute('title');
    }
    const month =
      /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      const words = text.textContent ?? '';
      if (month.test(words.trim())) text.textContent = 'March 2026';
      else if (/\d\.\d/.test(words)) {
        text.textContent = words.replaceAll(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '203.0.113.7');
      }
    }
  }, fixedDates);
}

/**
 * Photographs the whole window in light and then dark, each time brought up by `scene` from a fresh
 * page load, as `docs/guide/user/images/<page>/<name>.<theme>.png`, squeezed to a palette PNG.
 */
export async function photograph(
  page: Page,
  picture: { page: string; name: string },
  scene: () => Promise<void>,
): Promise<void> {
  // From the first paint on: a transition caught half-way (a focus ring fading) changes pixels.
  await page.addInitScript((css) => {
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    });
  }, stillCss);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await scene();
    // Let late answers (thumbnails, counts) land first, so the screen has stopped changing. The
    // network is never quiet while uploads are held, so that wait gives up after a while.
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await page.waitForTimeout(500);
    await fixChangingTexts(page);
    await page.mouse.move(0, 0);
    const shot = await page.screenshot({
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      style: stillCss,
    });
    const squeezed = await sharp(shot)
      .png({ palette: true, quality: 90, compressionLevel: 9, effort: 10 })
      .toBuffer();
    const path = join(imagesFolder, picture.page, `${picture.name}.${colorScheme}.png`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, squeezed);
  }
}

/** Opens Documents, then the top folder `name` from the sidebar, its documents listed. */
export async function openFolder(page: Page, name: string): Promise<void> {
  await page.goto('/');
  const link = page.getByRole('complementary').getByRole('link', { name, exact: true });
  // A click before the page has hydrated may go nowhere yet: click again until the folder opens.
  await expect(async () => {
    await link.click();
    await expect(page).toHaveURL(/\/folders\//, { timeout: 2000 });
  }).toPass();
  await page.locator('[data-document]').first().waitFor();
}

/**
 * Holds every new upload on `page` before a byte reaches the server, until the page closes, so the
 * upload panel stays on screen and nothing is saved: the sample data stays the same. Letting them
 * go, even cut, would let the panel send the files still waiting.
 */
export async function holdUploads(page: Page): Promise<void> {
  const never = new Promise<never>(() => undefined);
  await page.route(/\/api\/v1\/documents(\?.*)?$/, async (each) => {
    if (each.request().method() !== 'POST') return each.fallback();
    return never;
  });
}
