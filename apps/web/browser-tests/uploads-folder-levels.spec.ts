import { realPdf, twoPagePdf } from '@paperstack/config/test-files';
import { expect, type Page, test } from '@playwright/test';
import { chooseFiles } from './choose-files';
import { clickUntil } from './click-until';
import { openNewTopFolder } from './folders';
import { joinedMembers, stampedTeammate } from './join';
import { besideTitle } from './plugins';
import { signInOncePerFile } from './stack';

// Runs after the audit log and bulk tagging flows and before the limited folder and Viewer flows
// (files run in name order). The Owner invites Ali and Sara as Members with invite links (the
// stack has no email set up), makes "Finance", uploads a document into it, and through "Who has
// access" gives Ali "Can view" and Sara "Can edit". Ali previews the document but is offered no
// Download, Upload, document Rename, Delete or "Who has access", and is told why; Sara uploads
// a document and renames the Owner's, with no Delete. Lowered to "Can view" while her page is open,
// Sara's next rename is refused and her page soft-refreshes into the View-only look. The Owner
// deletes Finance at the end, also when a step fails, so the Viewer's tests still find only
// "Receipts" at the top.

signInOncePerFile();

const folder = 'Finance';

const documentRow = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ has: page.getByTitle(title, { exact: true }) });
/** The folder page's own buttons that start something new: upload, or a new folder. */
const newButtons = (page: Page) =>
  page.getByRole('main').getByRole('button', {
    name: /^Upload to |^New$|^New folder/,
    includeHidden: true,
  });
const detailsPanel = (page: Page) => page.getByRole('dialog', { name: /^Details for / });

/** The notice a Member at View sees on Finance's page: their role would allow all of these. */
const viewNotice = `You can view in ${folder}. You can't download, upload, edit or delete here. Ask someone who manages this folder for more.`;
const levelTooLow = "Your level in this folder doesn't allow this.";

test('the Owner gives Ali "Can view" and Sara "Can edit" on "Finance": Ali only views and previews, Sara renames and uploads until lowered to "Can view"', async ({
  page,
  browser,
}) => {
  const run = String(Date.now());
  const [ali, sara] = [stampedTeammate('Ali', run), stampedTeammate('Sara', run)];
  const joined = await joinedMembers(page, browser, [ali, sara]);
  const [aliPage, saraPage] = joined.map(({ them }) => them);
  if (!aliPage || !saraPage) throw new Error('Ali and Sara should have joined');

  // The Owner makes "Finance" at the top and uploads a document into it.
  const folderAddress = await openNewTopFolder(page, folder);
  try {
    await onFinance(page, { ali, sara, aliPage, saraPage }, folderAddress, run);
  } finally {
    for (const { theirs } of joined) await theirs.close();
    // The Owner deletes Finance (trashing its documents) even after a failed step, so later flows
    // don't meet it; through the api, as the page may be anywhere by then.
    const id = new URL(folderAddress).pathname.split('/').at(-1);
    await expect(async () => {
      expect((await page.request.delete(`/api/v1/folders/${id ?? ''}`)).status()).toBe(204);
    }).toPass();
  }
});

/** Ali and Sara, and each one's own page. */
interface Teammates {
  ali: { name: string };
  sara: { name: string };
  aliPage: Page;
  saraPage: Page;
}

/** The steps on Finance at `folderAddress`, from the Owner's upload to Sara lowered to "Can view". */
async function onFinance(
  page: Page,
  { ali, sara, aliPage, saraPage }: Teammates,
  folderAddress: string,
  run: string,
): Promise<void> {
  const title = `Supplier bill ${run}`;
  await chooseFiles(page.getByRole('button', { name: `Upload to ${folder}`, exact: true }), {
    name: `${title}.pdf`,
    mimeType: 'application/pdf',
    // A PDF a reader can draw, since Ali opens its preview; the comment keeps each run's file new.
    buffer: Buffer.concat([twoPagePdf(), Buffer.from(`% ${title}\n`)]),
  });
  await expect(documentRow(page, title)).toBeVisible();

  // Through "Who has access" (Finance stays open to everyone), Ali gets "Can view", Sara "Can edit".
  const accessButton = page.getByRole('button', { name: 'Who has access', exact: true });
  const panel = page.getByRole('dialog', { name: `Who has access to ${folder}` });
  await clickUntil(accessButton, panel);
  for (const [teammate, words] of [
    [ali, 'Can view'],
    [sara, 'Can edit'],
  ] as const) {
    await panel.getByRole('combobox', { name: 'Add people' }).fill(teammate.name);
    await panel.getByRole('option', { name: teammate.name }).click();
    await panel.getByRole('button', { name: 'Level to give: Can view' }).click();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${words}`) }).click();
    await panel.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(
      page.getByText(`${teammate.name} ${words.toLowerCase()} in ${folder} now.`),
    ).toBeVisible();
  }
  const people = panel.getByRole('region', { name: 'People with access' });
  await expect(
    people.getByRole('button', { name: `Level of ${ali.name}: Can view` }),
  ).toBeVisible();
  await expect(
    people.getByRole('button', { name: `Level of ${sara.name}: Can edit` }),
  ).toBeVisible();
  await panel.press('Escape');
  await expect(panel).toHaveCount(0);

  // Ali sees the document and is told why so little is offered: no Download, Upload, New folder
  // or "Who has access".
  await aliPage.goto(folderAddress);
  await expect(aliPage.getByRole('heading', { name: folder, level: 1 })).toBeVisible();
  const his = documentRow(aliPage, title);
  await expect(his).toBeVisible();
  await expect(aliPage.getByText(viewNotice)).toBeVisible();
  await expect(his.getByRole('link', { name: `Download ${title}` })).toHaveCount(0);
  await expect(newButtons(aliPage)).toHaveCount(0);
  await expect(aliPage.getByRole('button', { name: 'Who has access' })).toHaveCount(0);
  // The ⋯ beside the title offers Rename (a top folder's name belongs to the top, where Ali has the
  // Default level) and Export…, as anyone who can see a folder may export it, leaving out what they
  // may only view. Nothing else in Finance itself (Move to…, Delete, New folder).
  await clickUntil(
    aliPage.getByRole('main').getByRole('button', { name: `More actions for ${folder}` }),
    aliPage.getByRole('menuitem').first(),
  );
  await expect(aliPage.getByRole('menuitem')).toHaveText(['Rename', 'Export…']);
  await aliPage.keyboard.press('Escape');
  await expect(aliPage.getByRole('menuitem')).toHaveCount(0);

  // He opens the preview, with no Download in it, and the details panel offers no changes.
  const viewer = aliPage.getByRole('dialog', { name: `Preview of ${title}` });
  await clickUntil(his.getByRole('button', { name: `Preview ${title}` }), viewer);
  await expect(viewer.locator('[data-page]').first()).toBeVisible();
  await expect(viewer.getByRole('link', { name: `Download ${title}` })).toHaveCount(0);
  await aliPage.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  const hisPanel = aliPage.getByRole('dialog', { name: `Details for ${title}` });
  await expect(hisPanel).toBeVisible();
  await expect(hisPanel.getByRole('link', { name: `Download ${title}` })).toHaveCount(0);
  await expect(hisPanel.getByRole('button', { name: 'Edit title' })).toHaveCount(0);

  // Sara, at Edit, is told she can't delete. She uploads a document of her own into Finance.
  await saraPage.goto(folderAddress);
  await expect(saraPage.getByRole('heading', { name: folder, level: 1 })).toBeVisible();
  await expect(
    saraPage.getByText(
      `You can edit in ${folder}. You can't delete here. Ask someone who manages this folder for more.`,
    ),
  ).toBeVisible();
  const hers = `Sara's receipt ${run}`;
  await chooseFiles(saraPage.getByRole('button', { name: `Upload to ${folder}`, exact: true }), {
    name: `${hers}.pdf`,
    mimeType: 'application/pdf',
    buffer: realPdf(1024),
  });
  await expect(documentRow(saraPage, hers)).toBeVisible();

  // She renames the Owner's document, whose panel's ⋯ menu offers Download but no Move to trash.
  // The panel then stays open: the list reads its rows again while thumbnails are being made, so a
  // row opened later could already carry the level the Owner gives next.
  const herPanel = detailsPanel(saraPage);
  await clickUntil(besideTitle(documentRow(saraPage, title)), herPanel);
  const herMenu = saraPage.getByRole('menu');
  await clickUntil(herPanel.getByRole('button', { name: 'More', exact: true }), herMenu);
  await expect(herMenu.getByRole('menuitem', { name: 'Download' })).toBeVisible();
  await expect(herMenu.getByRole('menuitem', { name: 'Move to trash' })).toHaveCount(0);
  await saraPage.keyboard.press('Escape');
  await expect(herMenu).toHaveCount(0);
  await expect(herPanel).toBeVisible();
  const renamed = `Paid supplier bill ${run}`;
  await herPanel.getByRole('button', { name: 'Edit title' }).click();
  const titleBox = herPanel.getByRole('textbox', { name: 'Title' });
  await titleBox.fill(renamed);
  await titleBox.press('Enter');
  await expect(herPanel.getByRole('heading', { level: 2 })).toHaveText(renamed);
  await expect(documentRow(saraPage, renamed)).toBeVisible();

  // With Sara's page still open, the Owner lowers her to "Can view".
  await clickUntil(accessButton, panel);
  await people.getByRole('button', { name: `Level of ${sara.name}: Can edit` }).click();
  await page.getByRole('menuitemradio', { name: /^Can view/ }).click();
  await expect(page.getByText(`${sara.name} can view in ${folder} now.`)).toBeVisible();
  await expect(
    people.getByRole('button', { name: `Level of ${sara.name}: Can view` }),
  ).toBeVisible();
  await panel.press('Escape');
  await expect(panel).toHaveCount(0);

  // Her next rename, from the panel as it was, is refused, and the page soft-refreshes into what
  // she can do now: the View notice, and no Upload or New folder.
  await herPanel.getByRole('button', { name: 'Edit title' }).click();
  await titleBox.fill(`${renamed} again`);
  await titleBox.press('Enter');
  await expect(herPanel.getByRole('alert')).toHaveText(levelTooLow);
  await expect(saraPage.getByText(viewNotice)).toBeVisible();
  await expect(newButtons(saraPage)).toHaveCount(0);
  await expect(documentRow(saraPage, renamed)).toBeVisible();
}
