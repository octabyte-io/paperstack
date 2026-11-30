import { expect, type Page, test } from '@playwright/test';
import { latestEmailTo, linkInNewEmail, mailpitUrl, noMailpit } from './mailpit';
import { emailBox, owner, passwordBox, signIn } from './stack';

test('a made-up reset link says it no longer works, and tells no other site where it was', async ({
  page,
}) => {
  const response = await page.goto('/reset-password#made-up-token');
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');

  await expect(
    page.getByRole('heading', { name: 'This reset link no longer works' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Ask for a new one' }).click();
  await expect(page).toHaveURL('/forgot-password');
});

/**
 * Asks for a reset link for the owner from the forgot-password page (one of at most 2 requests
 * per run, under the 3 per 15 minutes brake), and answers the link from the new reset email.
 */
async function askForResetLink(page: Page): Promise<string> {
  const before = (await latestEmailTo(owner.email))?.ID;
  await page.goto('/forgot-password');
  await emailBox(page).fill(owner.email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  return linkInNewEmail(owner.email, {
    after: before,
    subject: 'Reset your PaperStack password',
    path: '/reset-password',
  });
}

/** Chooses `password` on the set-new-password page of `link`. */
async function chooseNewPassword(page: Page, link: string, password: string): Promise<void> {
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Save new password' }).click();
}

test(
  'a forgotten password is reset from the emailed link, then put back',
  { tag: '@email' },
  async ({ page }) => {
    test.skip(mailpitUrl === undefined, noMailpit);
    const newPassword = `a brand new sentence ${String(Date.now())}`;

    await page.goto('/sign-in');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL('/forgot-password');
    const link = await askForResetLink(page);

    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    const rules = page.getByRole('list', { name: 'Password rules' });
    const newPasswordBox = page.getByLabel('New password', { exact: true });
    await newPasswordBox.fill('short');
    await expect(rules.getByRole('listitem')).toHaveText([
      'At least 12 characters: not yet',
      'Not your email: done',
    ]);
    await newPasswordBox.fill(newPassword);
    await expect(rules.getByRole('listitem')).toHaveText([
      'At least 12 characters: done',
      'Not your email: done',
    ]);
    const noticesBefore = (await latestEmailTo(owner.email))?.ID;
    await page.getByRole('button', { name: 'Save new password' }).click();

    await expect(page).toHaveURL(/\/sign-in\?.*password-changed=1/);
    await expect(page.getByText('Password changed')).toBeVisible();
    await expect(page.getByText('Sign in with your new password.')).toBeVisible();
    await expect(emailBox(page)).toHaveValue(owner.email);
    await expect(passwordBox(page)).toBeFocused();
    await signIn(page, { email: owner.email, password: newPassword });
    await expect(page).toHaveURL('/');

    await expect
      .poll(async () => {
        const email = await latestEmailTo(owner.email);
        return email?.ID === noticesBefore ? undefined : email?.Subject;
      })
      .toBe('Your PaperStack password was changed');

    await page.goto(link);
    await expect(
      page.getByRole('heading', { name: 'This reset link no longer works' }),
    ).toBeVisible();

    // Put the owner's original password back, for the tests and smoke steps that follow.
    await chooseNewPassword(page, await askForResetLink(page), owner.password);
    await expect(page).toHaveURL(/\/sign-in\?.*password-changed=1/);
    await signIn(page);
    await expect(page).toHaveURL('/');
  },
);
