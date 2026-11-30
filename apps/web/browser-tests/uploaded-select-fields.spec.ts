import { expect, type Locator, test } from '@playwright/test';
import {
  addOptions,
  lineOf,
  newField,
  openFieldsCard,
  openFieldsPage,
  openOptionsPage,
  optionMenu,
  optionNames,
} from './fields';
import { sidebarLink, signInOncePerFile } from './stack';

// Runs after the upload tests (files run in name order) on their "Water bill", and before the
// Viewer tests, which find its options. Walks the select fields demo as the Owner: make
// "Department" (Select) and "Regions" (Multi-select), type their options into each options page's
// add box, choose Finance and tick EU and US in the details panel, see them kept after a reload,
// rename HR to People, remove the unused APAC at once and the used US after a count confirm.

signInOncePerFile();

/** The option chips a line shows (each chip carries its name as its hover text). */
const chipsOf = (line: Locator) => line.getByRole('definition').locator('span[title]');

test('the Owner makes "Department" and "Regions", chooses Finance, EU and US on "Water bill", renames HR to People, and removes APAC and then the used US', async ({
  page,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Department', 'Select');
  await newField(page, 'Regions', 'Multi-select');

  await openOptionsPage(page, 'Department');
  await addOptions(page, ['Finance', 'Legal', 'HR']);
  await openOptionsPage(page, 'Regions');
  await addOptions(page, ['EU', 'US', 'APAC']);

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  const card = await openFieldsCard(page);
  const department = lineOf(card, 'Department');
  const regions = lineOf(card, 'Regions');
  await expect(department).toContainText('Add');
  await expect(regions).toContainText('Add');

  await department.getByRole('button', { name: 'Edit department' }).click();
  const departmentMenu = page.getByRole('menu', { name: 'Department' });
  await departmentMenu.getByRole('menuitemradio', { name: 'Finance' }).click();
  await expect(departmentMenu).toHaveCount(0);
  await expect(chipsOf(department)).toHaveText(['Finance']);

  await regions.getByRole('button', { name: 'Edit regions' }).click();
  const regionsMenu = page.getByRole('menu', { name: 'Regions' });
  for (const name of ['EU', 'US']) {
    const tick = regionsMenu.getByRole('menuitemcheckbox', { name });
    await tick.click();
    await expect(tick).toHaveAttribute('aria-checked', 'true');
  }
  await expect(page.getByText('2 of 3 chosen')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(regionsMenu).toHaveCount(0);
  await expect(chipsOf(regions)).toHaveText(['EU', 'US']);

  // Both values come back from the api after a reload.
  await page.reload();
  await openFieldsCard(page);
  await expect(chipsOf(department)).toHaveText(['Finance']);
  await expect(chipsOf(regions)).toHaveText(['EU', 'US']);
  await page.keyboard.press('Escape');

  // Renaming HR to People shows in the Department menu.
  await openOptionsPage(page, 'Department');
  await optionMenu(page, 'HR', 'Rename');
  const nameBox = page.getByRole('textbox', { name: 'Option name' });
  await expect(nameBox).toHaveValue('HR');
  await nameBox.fill('People');
  await nameBox.press('Enter');
  await expect(nameBox).toHaveCount(0);
  await expect(optionNames(page)).toHaveText(['Finance', 'Legal', 'People']);

  await sidebarLink(page, 'Documents').click();
  await openFieldsCard(page);
  await department.getByRole('button', { name: 'Edit department' }).click();
  await expect(departmentMenu.getByRole('menuitemradio')).toHaveText([
    'None',
    'Finance',
    'Legal',
    'People',
  ]);
  await page.keyboard.press('Escape');
  await expect(departmentMenu).toHaveCount(0);
  await page.keyboard.press('Escape');

  // APAC is on no document, so it goes at once; US is on "Water bill", so it asks first.
  await openOptionsPage(page, 'Regions');
  await optionMenu(page, 'APAC', 'Remove');
  await expect(optionNames(page)).toHaveText(['EU', 'US']);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await optionMenu(page, 'US', 'Remove');
  const confirm = page.getByRole('alertdialog', { name: 'Remove US?' });
  await expect(confirm).toContainText('1 document has it.');
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(optionNames(page)).toHaveText(['EU']);
  // The removes were saved, not only shown.
  await page.reload();
  await expect(optionNames(page)).toHaveText(['EU']);

  await sidebarLink(page, 'Documents').click();
  await openFieldsCard(page);
  await expect(chipsOf(regions)).toHaveText(['EU']);
  await expect(chipsOf(department)).toHaveText(['Finance']);
});
