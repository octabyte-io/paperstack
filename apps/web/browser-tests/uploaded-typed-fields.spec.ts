import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';
import { lineOf, newField, openFieldsCard, openFieldsPage } from './fields';
import { sidebarLink, signInOncePerFile } from './stack';

// Runs after the first fields test (files run in name order) on its "Water bill", and before the
// Viewer tests, which find its values. Walks the date demo as the Owner in Berlin: make "Due Date"
// (Date), pick 12 March 2026 in the calendar on "Water bill", see it kept after a reload, and see
// the same day from New York. Then the date and time demo: make "Signed At" (Date and time), set 12
// March 2026 09:30 Berlin time and Save, see it kept after a reload, and see it in New York's time.
// Then the link demo: make "Portal Link" (Link), paste a bare address on "Water bill" and see the
// full one opening in a new tab, have a broken one refused, and see the link kept after a reload.
// Last the yes/no demo: make "Paid" (Yes/no), see "Not set" on "Water bill", tap Yes, and see it
// kept after a reload.

signInOncePerFile();

test.use({ locale: 'en-US', timezoneId: 'Europe/Berlin' });

/**
 * The documents list in a second browser for the same signed-in person, in New York. Close it with
 * `page.context().close()`.
 */
async function documentsFromNewYork(browser: Browser, context: BrowserContext): Promise<Page> {
  const newYork = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: 'en-US',
    timezoneId: 'America/New_York',
  });
  await newYork.addCookies(await context.cookies());
  const there = await newYork.newPage();
  await there.goto('/');
  return there;
}

test('the Owner in Berlin makes "Due Date", picks 12 March 2026 in the calendar on "Water bill", and New York sees the same day', async ({
  page,
  context,
  browser,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Due Date', 'Date');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  let card = await openFieldsCard(page);
  await expect(lineOf(card, 'Due Date')).toContainText('Add');

  await card.getByRole('button', { name: 'Edit due date' }).click();
  // Typing a day only moves the calendar to its month; clicking the day picks it.
  await page.getByRole('textbox', { name: 'Type a date' }).fill('2026-03-01');
  const march = page.getByRole('grid', { name: 'March 2026' });
  await expect(march).toBeVisible();
  await march.getByRole('button', { name: 'Thursday, March 12, 2026' }).click();
  await expect(march).toHaveCount(0);
  await expect(page.getByText("Set 'Due Date' to Mar 12, 2026")).toBeVisible();
  await expect(lineOf(card, 'Due Date').getByRole('definition')).toHaveText('Mar 12, 2026');

  // The day comes back from the api after a reload.
  await page.reload();
  card = await openFieldsCard(page);
  await expect(lineOf(card, 'Due Date').getByRole('definition')).toHaveText('Mar 12, 2026');

  // The same person in New York, six hours behind Berlin, sees 12 March too.
  const there = await documentsFromNewYork(browser, context);
  const theirCard = await openFieldsCard(there);
  await expect(lineOf(theirCard, 'Due Date').getByRole('definition')).toHaveText('Mar 12, 2026');
  await there.context().close();
});

test('the Owner in Berlin makes "Signed At", sets 12 March 2026 09:30 and Saves on "Water bill", and New York sees it in its own time', async ({
  page,
  context,
  browser,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Signed At', 'Date and time');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  let card = await openFieldsCard(page);
  await expect(lineOf(card, 'Signed At')).toContainText('Add');

  await card.getByRole('button', { name: 'Edit signed at' }).click();
  await expect(page.getByText('Central European Time')).toBeVisible();
  await page.getByRole('textbox', { name: 'Type a date' }).fill('2026-03-01');
  const march = page.getByRole('grid', { name: 'March 2026' });
  await march.getByRole('button', { name: 'Thursday, March 12, 2026' }).click();
  await page.getByRole('textbox', { name: 'Time' }).fill('09:30');
  // Nothing is saved before Save.
  await expect(lineOf(card, 'Signed At')).toContainText('Add');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(march).toHaveCount(0);
  await expect(page.getByText("Set 'Signed At' to Mar 12, 2026, 9:30 AM")).toBeVisible();
  const signed = (shown: Locator) => lineOf(shown, 'Signed At').getByRole('definition');
  await expect(signed(card)).toHaveText('Mar 12, 2026, 9:30 AM');

  // The moment comes back from the api after a reload.
  await page.reload();
  card = await openFieldsCard(page);
  await expect(signed(card)).toHaveText('Mar 12, 2026, 9:30 AM');

  // The same person in New York (already on summer time, four hours behind UTC) sees it in their
  // own time.
  const there = await documentsFromNewYork(browser, context);
  await expect(signed(await openFieldsCard(there))).toHaveText('Mar 12, 2026, 4:30 AM');
  await there.context().close();
});

test('the Owner makes "Portal Link", pastes acme.com/portal on "Water bill", has "htp:/x" refused, and still sees the link after a reload', async ({
  page,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Portal Link', 'Link');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  let card = await openFieldsCard(page);
  await card.getByRole('button', { name: 'Edit portal link' }).click();
  const box = card.getByRole('textbox', { name: 'Portal Link' });
  await box.fill(' acme.com/portal ');
  await box.press('Enter');
  await expect(box).toHaveCount(0);
  // Checked, never followed: the test stays off the internet.
  let link = lineOf(card, 'Portal Link').getByRole('link');
  await expect(link).toHaveText('https://acme.com/portal');
  await expect(link).toHaveAttribute('href', 'https://acme.com/portal');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

  // A broken address keeps the box open with the message; Esc keeps the saved link.
  await card.getByRole('button', { name: 'Edit portal link' }).click();
  await expect(box).toHaveValue('https://acme.com/portal');
  await box.fill('htp:/x');
  await box.press('Enter');
  await expect(card.getByRole('alert')).toHaveText(
    'Enter a web address starting with http:// or https://, like https://example.com.',
  );
  await expect(box).toHaveValue('htp:/x');
  await box.press('Escape');
  await expect(box).toHaveCount(0);

  // The link comes back from the api after a reload.
  await page.reload();
  card = await openFieldsCard(page);
  link = lineOf(card, 'Portal Link').getByRole('link');
  await expect(link).toHaveAttribute('href', 'https://acme.com/portal');
  await expect(link).toHaveAttribute('target', '_blank');
});

test('the Owner makes "Paid", taps Yes on "Water bill", and still sees Yes after a reload', async ({
  page,
}) => {
  await openFieldsPage(page);
  await newField(page, 'Paid', 'Yes/no');

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  let card = await openFieldsCard(page);
  let paid = card.getByRole('radiogroup', { name: 'Paid' });
  // Nobody has answered yet: "Not set", never "No".
  await expect(paid.getByRole('radio', { checked: true })).toHaveText('Not set');

  await paid.getByRole('radio', { name: 'Yes' }).click();
  await expect(card.getByRole('status')).toHaveText('Saved');
  await expect(paid.getByRole('radio', { checked: true })).toHaveText('Yes');

  // The answer comes back from the api after a reload.
  await page.reload();
  card = await openFieldsCard(page);
  paid = card.getByRole('radiogroup', { name: 'Paid' });
  await expect(paid.getByRole('radio', { checked: true })).toHaveText('Yes');
});
