import { realPdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { signIn, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order), each on its own freshly uploaded file.

signInOncePerFile();

/** Holds every upload the page sends until the returned function lets them go. */
async function holdUploads(page: Page): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  return letGo;
}

async function pick(page: Page, name: string) {
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), {
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(2048),
  });
}

/** Drops a file on the page's content, as a drag from the computer would; whether it was cancelled. */
const dropAFile = (page: Page) =>
  page.evaluate(() => {
    const files = new DataTransfer();
    files.items.add(new File(['%PDF-'], 'stray.pdf', { type: 'application/pdf' }));
    const drop = new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true });
    document.querySelector('main')?.dispatchEvent(drop);
    return drop.defaultPrevented;
  });

test('an upload keeps going on Settings, where the panel follows with "Go to Documents", and lands in the list', async ({
  page,
}) => {
  const letGo = await holdUploads(page);
  await pick(page, 'Moving day');
  const panel = page.getByRole('region', { name: 'Uploads' });
  await expect(panel).toContainText('0 of 1 uploaded');
  await expect(panel.getByRole('link', { name: 'Go to Documents' })).toHaveCount(0);

  // A sidebar link moves inside the app: the page is not loaded again, so this mark survives.
  await page.evaluate(() => Object.assign(window, { stayedOnPage: true }));
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL('/settings/organization');
  expect(await page.evaluate(() => 'stayedOnPage' in window)).toBe(true);
  await expect(panel).toContainText('0 of 1 uploaded');
  await expect(panel.getByRole('link', { name: 'Go to Documents' })).toHaveAttribute('href', '/');
  await expect(page.getByRole('button', { name: 'Upload to Documents' })).toHaveCount(0);
  expect(await dropAFile(page)).toBe(true);
  await expect(page).toHaveURL('/settings/organization');

  letGo();
  await expect(panel).toContainText('All done');
  // A clean batch that ended away from Documents waits there to be seen.
  await page.waitForTimeout(5000);
  await expect(panel).toContainText('All done');
  await page.getByRole('link', { name: 'Documents', exact: true }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('[data-document]').filter({ hasText: 'Moving day' })).toBeVisible();
  await expect(panel).toHaveCount(0, { timeout: 10_000 });
});

test('while an upload runs, Sign out asks first and Stay keeps you signed in; closing the tab asks "Leave site?"', async ({
  page,
}) => {
  await holdUploads(page);
  await pick(page, 'Still sending');
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('0 of 1 uploaded');

  await page.getByRole('button', { name: /^User menu for / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  const asking = page.getByRole('alertdialog', {
    name: '1 upload is still running. Signing out will stop it. Sign out anyway?',
  });
  await asking.getByRole('button', { name: 'Stay' }).click();
  await expect(asking).toHaveCount(0);
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText('0 of 1 uploaded');

  const leaving = new Promise<string>((resolve) => {
    page.once('dialog', (dialog) => {
      resolve(dialog.type());
      void dialog.accept();
    });
  });
  await page.close({ runBeforeUnload: true });
  expect(await leaving).toBe('beforeunload');
});

test('with nothing uploading, Sign out signs out at once with no warning', async ({ page }) => {
  // Signing out ends the session, so sign in afresh rather than end the one the file shares.
  await page.context().clearCookies();
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page).toHaveURL('/');
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: /^User menu for / }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in?signed-out=1');
  expect(dialogs).toEqual([]);
});

test('when the session ends mid-batch, the page goes straight to sign-in with no "Leave site?" in the way', async ({
  page,
}) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  let endSession = () => {};
  const ended = new Promise<void>((resolve) => (endSession = resolve));
  await page.route('**/api/v1/documents', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await ended;
    const problem = { title: 'Not signed in', status: 401, code: 'not_signed_in' };
    await route.fulfill({
      status: 401,
      json: { type: 'about:blank', detail: 'Sign in.', ...problem },
    });
  });
  await chooseFiles(
    page.getByRole('button', { name: 'Upload to Documents' }),
    ['One', 'Two', 'Three', 'Four'].map((name) => ({
      name: `${name}.pdf`,
      mimeType: 'application/pdf',
      buffer: realPdf(2048),
    })),
  );
  await expect(page.getByRole('region', { name: 'Uploads' })).toContainText(
    '3 sending · 1 waiting',
  );

  await page.context().clearCookies();
  endSession();

  await expect(page).toHaveURL(/^[^?]*\/sign-in\?(.*&)?expired=1/);
  await expect(page.getByText('Your session ended')).toBeVisible();
  expect(dialogs).toEqual([]);
});
