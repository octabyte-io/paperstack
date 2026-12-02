// What the fields browser tests share: the Fields settings page, a field's options page, and the
// Fields card on "Water bill"'s document page.
import { expect, type Locator, type Page } from '@playwright/test';
import { clickUntil } from './click-until';
import { openDocumentPage } from './plugins';
import { sidebarLink } from './stack';

/** The upload tests' document the fields tests fill in. */
export const documentTitle = 'Water bill';

/** Opens Settings › Fields from the sidebar. */
export async function openFieldsPage(page: Page): Promise<void> {
  await sidebarLink(page, 'Settings').click();
  await expect(page).toHaveURL('/settings/organization');
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Fields', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/fields');
  await expect(page.getByRole('heading', { name: 'Fields', level: 1 })).toBeVisible();
}

/**
 * Makes a field from "New field" on the Fields page, of `type` ("Text", "Number", "Date", "Date and
 * time", "Link", "Yes/no", "User", "Select", "Multi-select").
 */
export async function newField(
  page: Page,
  name: string,
  type:
    | 'Text'
    | 'Number'
    | 'Date'
    | 'Date and time'
    | 'Link'
    | 'Yes/no'
    | 'User'
    | 'Select'
    | 'Multi-select',
): Promise<void> {
  const nameBox = page.getByRole('textbox', { name: 'Field name' });
  await clickUntil(page.getByRole('button', { name: 'New field', exact: true }), nameBox);
  await nameBox.fill(name);
  await page
    .getByRole('radiogroup', { name: 'Type' })
    .getByRole('radio', { name: type, exact: true })
    .click();
  await page.getByRole('button', { name: 'Add field', exact: true }).click();
  await expect(nameBox).toHaveCount(0);
  await expect(fieldNames(page)).toContainText([name]);
}

/** The field names in the Fields table, in its order. */
export const fieldNames = (page: Page) =>
  page.getByRole('table', { name: 'Fields' }).locator('[data-field-name]');

/**
 * Opens "Water bill"'s document page from the documents list and answers the Fields card on its
 * Details tab, which lists every field (the details panel shows only the filled-in ones).
 */
export async function openFieldsCard(page: Page): Promise<Locator> {
  const card = (await openDocumentPage(page, documentTitle))
    .getByRole('tabpanel', { name: 'Details' })
    .getByRole('region', { name: 'Fields' });
  await expect(card).toBeVisible();
  return card;
}

/** The Fields card's line for the field `name` (its name, then its value). */
export const lineOf = (card: Locator, name: string) =>
  card
    .locator('dl > div')
    .filter({ has: card.page().getByRole('term').getByText(name, { exact: true }) });

/** Opens field `name`'s options page from its "Options" link in the Fields table. */
export async function openOptionsPage(page: Page, name: string): Promise<void> {
  await openFieldsPage(page);
  await page
    .getByRole('table', { name: 'Fields' })
    .getByRole('row')
    .filter({ hasText: name })
    .getByRole('link', { name: /^Options/ })
    .click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

/** Types each option into the "Add an option" box, pressing Enter after each. */
export async function addOptions(page: Page, names: string[]): Promise<void> {
  const box = page.getByRole('textbox', { name: 'Add an option' });
  for (const name of names) {
    await box.fill(name);
    await box.press('Enter');
    await expect(box).toHaveValue('');
  }
  await expect(optionNames(page)).toHaveText(names);
}

/** The option names on the options page, in order. */
export const optionNames = (page: Page) =>
  page.getByRole('table', { name: 'Options' }).locator('[data-option-name]');

/** Opens option `name`'s ⋯ menu on the options page and picks `item`. */
export async function optionMenu(page: Page, name: string, item: string): Promise<void> {
  await page.getByRole('button', { name: `More for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
