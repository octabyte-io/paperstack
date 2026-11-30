import { expect, test } from '@playwright/test';
import { joinWithLink } from './join';
import { latestEmailTo, mailpitUrl, noMailpit } from './mailpit';
import { owner, signIn } from './stack';

// Only on a stack whose email goes to a Mailpit (see mailpit.ts).

test(
  'the owner invites someone by email; they open the emailed link and join',
  { tag: '@email' },
  async ({ page, browser }) => {
    test.skip(mailpitUrl === undefined, noMailpit);
    // A new address each run, so the email found is this run's.
    const teammate = { email: `emailed-${String(Date.now())}@example.com`, name: 'Em Ailed' };
    await page.goto('/sign-in');
    await signIn(page);
    await expect(page).toHaveURL('/');
    await page.goto('/team');
    await page.getByText('+ Invite someone by email').click();
    await page.getByRole('textbox', { name: 'Email' }).fill(teammate.email);
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(page.getByText(`Invite sent to ${teammate.email}`)).toBeVisible();

    let link = '';
    await expect
      .poll(async () => {
        const email = await latestEmailTo(teammate.email);
        link = /\S+\/invite#[\w-]{43}/.exec(email?.Text ?? '')?.[0] ?? '';
        return email?.Subject;
      })
      .toBe(`${owner.name} invited you to join ${owner.organizationName} on PaperStack`);

    const { theirs } = await joinWithLink(browser, link, teammate);
    await theirs.close();
  },
);
