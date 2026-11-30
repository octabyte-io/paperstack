import { expect, test } from '@playwright/test';
import { signIn, viewer } from './stack';
import { deactivateOnTeamPage } from './team';

// `pnpm smoke` runs this flow on its own, after every other browser test (tagged `@deactivate`, left
// out of the earlier runs), so no other test meets the Viewer deactivated. It ends with them active again.

test(
  'the owner deactivates the signed-in Viewer, who is sent to sign in and refused, then reactivates them',
  { tag: '@deactivate' },
  async ({ browser }) => {
    const ownerBrowser = await browser.newContext();
    const viewerBrowser = await browser.newContext();
    try {
      const theirs = await viewerBrowser.newPage();
      await theirs.goto('/sign-in');
      await signIn(theirs, viewer);
      await expect(theirs).toHaveURL('/');

      const page = await ownerBrowser.newPage();
      await page.goto('/sign-in');
      await signIn(page);
      await expect(page).toHaveURL('/');
      const { row, panel } = await deactivateOnTeamPage(page, viewer.email);
      await expect(row.getByLabel(/^Role of /)).toHaveCount(0);

      await theirs.goto('/');
      await expect(theirs).toHaveURL('/sign-in?expired=1');
      await expect(theirs.getByText('Your session ended')).toBeVisible();
      await signIn(theirs, viewer);
      await expect(
        theirs.getByRole('alert').filter({ hasText: "You've been deactivated on this team" }),
      ).toContainText('Ask the owner or an admin.');
      await expect(theirs).toHaveURL(/\/sign-in/);

      await panel.getByRole('button', { name: 'Reactivate' }).click();
      await expect(panel.getByText(/ is active again$/)).toBeVisible();
      await expect(row).not.toHaveAttribute('data-deactivated');
      await expect(row.getByLabel(/^Role of /)).toBeVisible();

      await signIn(theirs, viewer);
      await expect(theirs).toHaveURL('/');
    } finally {
      await ownerBrowser.close();
      await viewerBrowser.close();
    }
  },
);
