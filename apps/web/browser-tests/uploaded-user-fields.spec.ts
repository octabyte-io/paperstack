import { expect, test } from '@playwright/test';
import { lineOf, newField, openFieldsCard, openFieldsPage } from './fields';
import { copiedInviteLink, joinWithLink } from './join';
import { owner, sidebarLink, signInOncePerFile } from './stack';
import { deactivateOnTeamPage } from './team';

// Runs after the other fields tests (files run in name order) on their "Water bill", and before the
// Viewer tests, which find the Owner left in "Reviewer". Walks the user fields demo as the Owner:
// invite a new "Sara Hill", who joins with the copied link; make "Reviewer" (User); type "sa" on
// "Water bill" and pick Sara, kept after a reload; deactivate her on the Team page, after which she
// shows greyed and "Deactivated" and "sa" no longer suggests her; remove her with ×; claim with "Me".

signInOncePerFile();

test('the Owner picks a new teammate "Sara Hill" in "Reviewer" on "Water bill", deactivates her, sees her greyed and no longer offered, and removes her', async ({
  page,
  browser,
}) => {
  // A new address each run, so the test can run again on the same stack.
  const sara = { email: `sara-${String(Date.now())}@example.com`, name: 'Sara Hill' };
  const link = await copiedInviteLink(page, sara.email);
  const { theirs } = await joinWithLink(browser, link, sara);
  await theirs.close();

  await openFieldsPage(page);
  await newField(page, 'Reviewer', 'User');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  const card = await openFieldsCard(page);
  const reviewer = lineOf(card, 'Reviewer');
  const box = reviewer.getByRole('combobox', { name: 'Pick a user for Reviewer' });
  const userList = page.getByRole('listbox', { name: 'Users for Reviewer' });
  await box.fill('sa');
  await userList.getByRole('option', { name: 'Sara Hill' }).click();
  await expect(page.getByText("Set 'Reviewer' to 'Sara Hill'")).toBeVisible();
  const chips = reviewer.getByRole('list', { name: 'Reviewer' }).getByRole('listitem');
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText('Sara Hill');

  // Sara comes back from the api after a reload.
  await page.reload();
  await openFieldsCard(page);
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText('Sara Hill');
  await expect(chips).not.toContainText('Deactivated');

  await deactivateOnTeamPage(page, sara.email);

  await page.goto('/');
  await openFieldsCard(page);
  const chip = chips.filter({ hasText: 'Sara Hill' });
  await expect(chip).toContainText('Sara Hill· Deactivated');
  // Her initials circle is greyed.
  await expect(chip.getByText('SH', { exact: true })).toHaveCSS('filter', /grayscale/);

  // Typing "sa" no longer suggests her: only active teammates are offered.
  await box.fill('sa');
  await expect(page.getByText('No matching teammates')).toBeVisible();
  await expect(userList.getByRole('option', { name: /Sara Hill/ })).toHaveCount(0);
  await box.press('Escape');

  await chip.getByRole('button', { name: 'Remove Sara Hill' }).click();
  await expect(
    page.getByText(
      "Removed 'Sara Hill' from 'Reviewer'. Sara Hill can't be added back while deactivated.",
    ),
  ).toBeVisible();
  await expect(chips).toHaveCount(0);

  // The Owner claims the now empty field with "Me", for the Viewer tests to find.
  await reviewer.getByRole('button', { name: 'Me', exact: true }).click();
  await expect(chips).toHaveCount(1);
  await expect(chips).toContainText(owner.name);
});
