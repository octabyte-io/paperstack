import { realPdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { addTags, answer, fieldNamed, type Named, setValue, tagNamed } from './api';
import { chooseFiles } from './choose-files';
import { openOptionsPage, optionMenu, optionNames } from './fields';
import { signIn, signInOncePerFile, viewer } from './stack';

// Runs after the Viewer tests (files run in name order), which still find "Finance" on "Water
// bill". Walks the filter-by-field demo: the Owner makes (or finds, as the fields tests left them)
// the select field "Department" with "Finance", the date field "Due Date" and the tag "Invoice"
// through the api, uploads two documents into a folder of its own (so the filter picks only them),
// and sets Finance on both, due 15 Oct on one and 20 Nov on the other, both tagged Invoice. In the
// filter field the Owner adds "Department is Finance" (both rows, each with its value pills), then
// "Due Date before 31 Oct" (one row) and the tag, and copies the page address. The Viewer, in a
// browser of its own, opens that link and sees the same row and chips. The Owner removes Finance;
// the Viewer reloads, is told the condition was dropped, and keeps the other chips. The folder is
// deleted at the end.

signInOncePerFile();

test.use({ locale: 'en-US' });

const folderName = 'Shared filter';
const dueSoon = { title: 'October invoice', due: '2026-10-15', shown: 'Oct 15, 2026' };
const dueLater = { title: 'November invoice', due: '2026-11-20', shown: 'Nov 20, 2026' };

/** The option `name` of the select field `field`, added through the api unless it is there. */
async function optionNamed(
  api: APIRequestContext,
  field: Named & { options?: Named[] },
  name: string,
): Promise<Named> {
  const found = field.options?.find((option) => option.name === name);
  if (found) return found;
  return answer(await api.post(`/api/v1/fields/${field.id}/options`, { data: { name } }));
}

const rows = (page: Page) => page.locator('[data-document]');
const rowOf = (page: Page, title: string) => rows(page).filter({ hasText: title });
/** The value pills under a row's name, one per filtered field it has a value for. */
const pillsOf = (row: Locator) =>
  row.getByRole('list', { name: 'Filtered field values' }).getByRole('listitem');
/** The filter's chips in the top bar: the tags, then the field conditions. */
const chipsOf = (page: Page) =>
  page.getByRole('list', { name: 'Filtered by' }).getByRole('listitem');
const filterField = (page: Page) => page.getByRole('combobox', { name: 'Filter by tag or field' });

/** Types `name` in the filter field and picks the field of that name, opening its conditions. */
async function pickField(page: Page, name: string): Promise<void> {
  await filterField(page).fill(name);
  await page
    .getByRole('group', { name: 'Fields' })
    .getByRole('option', { name, exact: true })
    .click();
}

test('the Owner filters by Department, Due Date and a tag and shares the link; the Viewer sees the same list, and the dropped note once Finance is removed', async ({
  page,
  browser,
}) => {
  const api = page.request;
  const department = await fieldNamed(api, 'Department', 'select');
  const finance = await optionNamed(api, department, 'Finance');
  const dueDate = await fieldNamed(api, 'Due Date', 'date');
  const invoice = await tagNamed(api, 'Invoice');
  const folder = await answer<Named>(
    await api.post('/api/v1/folders', { data: { name: folderName, parentId: null } }),
  );

  await page.goto(`/folders/${folder.id}`);
  await expect(page.getByRole('heading', { name: folderName, level: 1 })).toBeVisible();
  await chooseFiles(
    page.getByRole('button', { name: `Upload to ${folderName}`, exact: true }),
    [dueSoon, dueLater].map(({ title }) => ({
      name: `${title}.pdf`,
      mimeType: 'application/pdf',
      buffer: realPdf(1024),
    })),
  );
  const documentIds: string[] = [];
  for (const { title, due } of [dueSoon, dueLater]) {
    const row = rowOf(page, title);
    await expect(row).toBeVisible();
    const id = (await row.getAttribute('data-document')) ?? '';
    documentIds.push(id);
    await setValue(api, id, department.id, finance.id);
    await setValue(api, id, dueDate.id, due);
  }
  await addTags(api, documentIds, [invoice.id]);
  await page.reload();
  await expect(rows(page)).toHaveCount(2);

  // "Department is Finance": both rows stay, each showing its Finance pill.
  await pickField(page, 'Department');
  await page
    .getByRole('listbox', { name: 'Conditions on Department' })
    .getByRole('option', { name: 'is any of' })
    .click();
  await page
    .getByRole('listbox', { name: 'Options for Department' })
    .getByRole('option', { name: 'Finance' })
    .click();
  await page.getByRole('button', { name: 'Add to filter' }).click();
  await expect(page).toHaveURL(/\?field=/);
  await expect(chipsOf(page)).toHaveText(['Department is Finance']);
  await expect(rows(page)).toHaveCount(2);
  for (const title of [dueSoon.title, dueLater.title]) {
    await expect(pillsOf(rowOf(page, title))).toHaveText([/^Department\s*Finance$/]);
  }

  // "Due Date before 31 Oct" narrows the list to the October invoice.
  await pickField(page, 'Due Date');
  await page
    .getByRole('listbox', { name: 'Conditions on Due Date' })
    .getByRole('option', { name: 'before', exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Type a date' }).fill('2026-10-01');
  const october = page.getByRole('grid', { name: 'October 2026' });
  await october.getByRole('button', { name: 'Saturday, October 31, 2026' }).click();
  await page.getByRole('button', { name: 'Add to filter' }).click();
  await expect(chipsOf(page)).toHaveText(['Department is Finance', 'Due Date before Oct 31, 2026']);
  await expect(rows(page)).toHaveCount(1);
  await expect(pillsOf(rowOf(page, dueSoon.title))).toHaveText([
    /^Department\s*Finance$/,
    new RegExp(`^Due Date\\s*${dueSoon.shown}$`),
  ]);

  // The tag "Invoice" joins them; the October invoice has it too.
  await filterField(page).fill('Invoice');
  await page.getByRole('option', { name: 'Invoice', exact: true }).click();
  const chips = ['Invoice', 'Department is Finance', 'Due Date before Oct 31, 2026'];
  await expect(chipsOf(page)).toHaveText(chips);
  await expect(rows(page)).toHaveCount(1);
  await expect(rowOf(page, dueSoon.title)).toBeVisible();
  const link = page.url();
  expect(new URL(link).pathname).toBe(`/folders/${folder.id}`);
  expect(new URL(link).searchParams.getAll('field')).toHaveLength(2);
  expect(new URL(link).searchParams.getAll('tag')).toEqual([invoice.id]);

  // The Viewer, in a browser of its own, opens the copied link and sees the same list.
  const theirs = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    locale: 'en-US',
  });
  const there = await theirs.newPage();
  await there.goto('/sign-in');
  await signIn(there, viewer);
  await expect(there).toHaveURL('/');
  await there.goto(link);
  await expect(chipsOf(there)).toHaveText(chips);
  await expect(rows(there)).toHaveCount(1);
  await expect(pillsOf(rowOf(there, dueSoon.title))).toHaveText([
    /^Department\s*Finance$/,
    new RegExp(`^Due Date\\s*${dueSoon.shown}$`),
  ]);

  // The Owner removes Finance, which the two invoices (and "Water bill") have.
  await openOptionsPage(page, 'Department');
  await optionMenu(page, 'Finance', 'Remove');
  const confirm = page.getByRole('alertdialog', { name: 'Remove Finance?' });
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(optionNames(page)).not.toContainText(['Finance']);

  // The Viewer reloads: the Department condition is dropped with a note; the other chips stay.
  await there.reload();
  await expect(there.getByText(/was removed from Department/)).toBeVisible();
  await expect(chipsOf(there)).toHaveText(['Invoice', 'Due Date before Oct 31, 2026']);
  await expect(rows(there)).toHaveCount(1);
  await expect(pillsOf(rowOf(there, dueSoon.title))).toHaveText([
    new RegExp(`^Due Date\\s*${dueSoon.shown}$`),
  ]);
  await expect(there).not.toHaveURL(new RegExp(department.id));
  await theirs.close();

  const deleted = await api.delete(`/api/v1/folders/${folder.id}`);
  expect(deleted.status()).toBe(204);
});
