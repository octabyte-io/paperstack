import { expect, test } from '@playwright/test';
import { latestEmailTo, mailpitUrl, noMailpit } from './mailpit';
import { owner, signIn } from './stack';

test(
  'the owner sends a test email from Settings › Email and it arrives',
  { tag: '@email' },
  async ({ page }) => {
    test.skip(mailpitUrl === undefined, noMailpit);
    // A new address each run, so the email found is this run's.
    const to = `test-email-${String(Date.now())}@example.com`;

    await page.goto('/sign-in');
    await signIn(page);
    await expect(page).toHaveURL('/');
    await page.goto('/settings/email');
    await expect(page.getByRole('heading', { name: 'Email', exact: true })).toBeVisible();

    const sendTo = page.getByRole('textbox', { name: 'Send to' });
    await expect(sendTo).toHaveValue(owner.email);
    await sendTo.fill(to);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Test email sent')).toBeVisible();
    await expect(page.getByText(`Sent to ${to}.`)).toBeVisible();

    await expect
      .poll(async () => {
        const email = await latestEmailTo(to);
        return email && { subject: email.Subject, to: email.To.map(({ Address }) => Address) };
      })
      .toEqual({ subject: 'Test email from PaperStack', to: [to] });
  },
);
