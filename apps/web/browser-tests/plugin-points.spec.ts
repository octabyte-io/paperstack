import { realPdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { answer, type Named } from './api';
import { clickUntil } from './click-until';
import { pickTab } from './frames';
import { joinedMember } from './join';
import {
  chipsOf,
  deleteLeftovers,
  expectTags,
  installAndTurnOn,
  openDetails,
  openPluginMenu,
  openPlugins,
  rowOf,
  workerTimeout,
} from './plugins';
import { signInOncePerFile } from './stack';

// The plugin points demo, on a stack whose plugins folder holds the built "Auto-tag by file
// type" and "Auto-tag copy" (the built Auto-tag renamed, so not official), as `pnpm smoke`'s does
// (scripts/smoke-plugins.ts). Sara, the Owner, turns Auto-tag on with five untagged documents. She
// selects three and picks "Re-tag" in the selection bar: "Started Re-tag on 3 documents", a running
// pill on their rows, then "Re-tag done on 3 documents" and their tags. She right-clicks a fourth
// and picks "Re-tag" in Auto-tag's group of its row menu, which tags it. A PDF shows "Auto-tagged:
// PDF" in its Facts card, and its "Auto-tag history" tab (under "More ▾" on a narrow panel) lists the tag in the
// "Official plugin" card. Settings → Plugins → Auto-tag shows its rule preview, and "Clear auto-tag
// history", once confirmed, empties the tab while the tags stay. Ali, a Member, selects three
// documents, one of them a limited document he may only view: "Re-tag" is greyed out with "2 of 3",
// and Settings → Plugins is closed to him, settings section and all. Once Auto-tag is off, its tab,
// fact, bulk button and row-menu items are gone and its settings section is a grey line. Auto-tag
// copy, turned on, tags a new PDF; its tab shows in the "Not official · sandboxed" card, and its
// sandboxed settings section clears its history. (Escape check's sandboxed tab and settings section
// finding every way out blocked are in plugin-escape-check.spec.ts.) Runs before the upload tests
// (files run in name order), which start from an organization with no documents, so it deletes its
// documents and tags for good, uninstalls both plugins deleting their data and deactivates Ali,
// through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const copy = { name: 'auto-tag-copy', displayName: 'Auto-tag copy' };

/** The five documents there before Auto-tag is on, and the one Auto-tag copy tags, by title. */
const files = {
  invoice: { title: 'Points invoice', type: 'application/pdf', tag: 'PDF' },
  notes: { title: 'Points notes', type: 'text/plain', tag: 'Text' },
  memo: { title: 'Points memo', type: 'text/plain', tag: 'Text' },
  receipt: { title: 'Points receipt', type: 'application/pdf', tag: 'PDF' },
  salary: { title: 'Points salary', type: 'application/pdf', tag: 'PDF' },
  scan: { title: 'Points scan', type: 'application/pdf', tag: 'PDF' },
} as const;

type File = (typeof files)[keyof typeof files];

/** Uploads `file` through the api, its bytes its own; answers its id. */
async function upload(api: APIRequestContext, file: File, size: number): Promise<string> {
  const extension = file.type === 'application/pdf' ? 'pdf' : 'txt';
  const buffer =
    file.type === 'application/pdf' ? realPdf(size) : Buffer.from(`${file.title}\n`, 'utf8');
  const made = await answer<Named>(
    await api.post('/api/v1/documents', {
      multipart: { file: { name: `${file.title}.${extension}`, mimeType: file.type, buffer } },
    }),
  );
  return made.id;
}

/** The selection bar. */
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Selected documents' });

/** Opens the row menu of the row titled `title` by a right-click; answers the menu. */
async function openRowMenu(page: Page, title: string): Promise<Locator> {
  const menu = page.getByRole('menu');
  await clickUntil(rowOf(page, title).getByTitle(title, { exact: true }), menu, {
    button: 'right',
  });
  return menu;
}

/** `plugin`'s group in the open row `menu`. */
const groupOf = (menu: Locator, plugin: { displayName: string }) =>
  menu.getByRole('group').filter({ hasText: plugin.displayName });

/** Opens `plugin`'s page under Settings → Plugins; answers its details panel. */
async function openPluginPage(page: Page, plugin: { name: string; displayName: string }) {
  await openPlugins(page);
  await (await openPluginMenu(page, plugin)).getByRole('menuitem', { name: 'Details' }).click();
  return page.getByRole('dialog', { name: `Details for ${plugin.displayName}` });
}

test('Sara re-tags three documents from the selection bar and a fourth from its row menu, sees the fact and the history tab, and clears the history from Settings; Ali, a Member, sees Re-tag greyed out “2 of 3” and no settings; once Auto-tag is off it is gone everywhere; Auto-tag copy’s tab and settings section work sandboxed', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(8 * workerTimeout);
  const ids: Record<keyof typeof files, string> = {
    invoice: await upload(page.request, files.invoice, 3072),
    notes: await upload(page.request, files.notes, 0),
    memo: await upload(page.request, files.memo, 0),
    receipt: await upload(page.request, files.receipt, 3584),
    salary: await upload(page.request, files.salary, 4096),
    scan: '',
  };
  // The salary is limited to Ali at View: plugins can't see it.
  const ali = await joinedMember(page.request, browser, baseURL ?? '', { name: 'Ali Points' });
  await answer(
    await page.request.put(`/api/v1/documents/${ids.salary}/access/limited`, {
      data: { limited: true, people: [{ userId: ali.userId, level: 'view' }] },
    }),
  );

  // Sara turns Auto-tag on; the five documents there already stay untagged.
  await openPlugins(page);
  await installAndTurnOn(page, autoTag);
  await page.goto('/');
  for (const file of [files.invoice, files.notes, files.memo, files.receipt]) {
    await expect(chipsOf(rowOf(page, file.title))).toHaveCount(0);
  }

  // Three selected, "Re-tag" in the selection bar: started, running, done, and tagged.
  for (const file of [files.invoice, files.notes, files.memo]) {
    await page.getByRole('checkbox', { name: `Select ${file.title}` }).check();
  }
  await bar(page)
    .getByRole('button', { name: /^Re-tag/ })
    .click();
  await expect(page.getByText('Started Re-tag on 3 documents')).toBeVisible();
  await expect(rowOf(page, files.invoice.title).getByText('Re-tag…')).toBeVisible();
  await expect(page.getByText('Re-tag done on 3 documents')).toBeVisible({
    timeout: workerTimeout,
  });
  for (const file of [files.invoice, files.notes, files.memo]) {
    await expect(chipsOf(rowOf(page, file.title))).toHaveText([file.tag]);
  }

  // A fourth, right-clicked: "Re-tag" in Auto-tag's group of its row menu tags it.
  const menu = await openRowMenu(page, files.receipt.title);
  await groupOf(menu, autoTag).getByRole('menuitem', { name: 'Re-tag' }).click();
  await expect(page.getByText(/^Tagged \S/)).toBeVisible({ timeout: workerTimeout });
  await expectTags(page, rowOf(page, files.receipt.title), [files.receipt.tag]);

  // The PDF's fact, and its history tab (under "More ▾" when the strip is narrow), in the
  // "Official plugin" card.
  let panel = await openDetails(page, files.invoice.title);
  await expect(panel.locator('dl > div').filter({ hasText: 'Auto-tagged' })).toHaveText(
    /Auto-tagged\s*PDF$/,
  );
  let tab = await pickTab(page, panel, 'Auto-tag history');
  await expect(tab.getByText('Official plugin')).toBeVisible();
  await expect(
    tab.getByRole('list', { name: 'Auto-tag history' }).getByRole('listitem'),
  ).toHaveText([/PDF/]);

  // Settings → Plugins → Auto-tag: the rule preview, and the history cleared; the tags stay.
  let details = await openPluginPage(page, autoTag);
  let section = details.getByRole('region', { name: 'Auto-tag', exact: true });
  await expect(section.getByText('Tagging new documents: on')).toBeVisible();
  await expect(section.getByRole('list', { name: 'Auto-tag rules' })).toContainText('PDF');
  await section.getByRole('button', { name: 'Clear auto-tag history' }).click();
  await section.getByRole('button', { name: 'Yes, clear history' }).click();
  await expect(page.getByText(/^Cleared \d+ record/)).toBeVisible();
  panel = await openDetails(page, files.invoice.title);
  tab = await pickTab(page, panel, 'Auto-tag history');
  await expect(tab.getByText('Auto-tag hasn’t tagged this document.')).toBeVisible();
  await expect(chipsOf(rowOf(page, files.invoice.title))).toHaveText([files.invoice.tag]);

  // Ali, a Member: one of his three is the salary document, limited, so plugins can't see it and
  // Re-tag is greyed out "2 of 3" with the "can't see" reason. The demo uses a limited document
  // rather than a View-only one because folder levels apply per folder, not per document; the
  // "can't edit" reason is covered by the web's unit tests. Settings → Plugins, settings section
  // and all, is closed to him.
  await ali.page.goto('/');
  for (const file of [files.invoice, files.notes, files.salary]) {
    await ali.page.getByRole('checkbox', { name: `Select ${file.title}` }).check();
  }
  const theirs = bar(ali.page).getByRole('button', { name: /^Re-tag/ });
  await expect(theirs).toContainText('2 of 3');
  await expect(theirs).toBeDisabled();
  await expect(theirs).toHaveAttribute('title', /can.t see 1 of the selected documents/);
  await ali.page.goto('/settings/plugins');
  await expect(ali.page.getByText("You don't have access to this page")).toBeVisible();
  await expect(ali.page.getByRole('region', { name: 'Auto-tag', exact: true })).toHaveCount(0);

  // Auto-tag turned off: no tab, fact, bulk button or row-menu items; the settings grey line.
  expect((await page.request.post(`/api/v1/plugins/${autoTag.name}/disable`)).status()).toBe(200);
  panel = await openDetails(page, files.invoice.title);
  await expect(panel.getByText('Uploaded by')).toBeVisible();
  await expect(panel.getByText('Auto-tagged')).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: 'More' })).toHaveCount(0);
  await expect(panel.getByRole('tab', { name: 'Auto-tag history' })).toHaveCount(0);
  await page.goto('/');
  const box = page.getByRole('checkbox', { name: `Select ${files.notes.title}` });
  await box.check();
  await expect(bar(page).getByRole('button', { name: 'Tags' })).toBeVisible();
  await expect(bar(page).getByRole('button', { name: /^Re-tag/ })).toHaveCount(0);
  await box.uncheck();
  await expect(groupOf(await openRowMenu(page, files.memo.title), autoTag)).toHaveCount(0);
  await page.keyboard.press('Escape');
  details = await openPluginPage(page, autoTag);
  await expect(
    details.getByText(`${autoTag.displayName}’s own settings show here once it’s on and running`),
  ).toBeVisible();
  await expect(details.getByRole('region', { name: 'Auto-tag', exact: true })).toHaveCount(0);

  // Auto-tag copy, not official, turned on, tags a new PDF; its tab is sandboxed.
  await answer(await page.request.post(`/api/v1/plugins/${copy.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${copy.name}/enable`, {
      data: { approvedScopes: ['documents:write', 'tags:write'] },
    }),
  );
  ids.scan = await upload(page.request, files.scan, 4608);
  await page.goto('/');
  await expectTags(page, rowOf(page, files.scan.title), [files.scan.tag]);
  panel = await openDetails(page, files.scan.title);
  tab = await pickTab(page, panel, 'Auto-tag history');
  await expect(tab.getByText('Not official · sandboxed')).toBeVisible();
  await expect(tab.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  const tabFrame = tab.locator('iframe').contentFrame();
  await expect(
    tabFrame.getByRole('list', { name: 'Auto-tag history' }).getByRole('listitem'),
  ).toHaveText([/PDF/], { timeout: workerTimeout });

  // Its sandboxed settings section clears its history; the tag stays.
  details = await openPluginPage(page, copy);
  section = details.getByRole('region', { name: 'Auto-tag', exact: true });
  await expect(section.getByText('Not official · sandboxed')).toBeVisible();
  const settingsFrame = section.locator('iframe').contentFrame();
  await expect(settingsFrame.getByText('Tagging new documents: on')).toBeVisible();
  await settingsFrame.getByRole('button', { name: 'Clear auto-tag history' }).click();
  await settingsFrame.getByRole('button', { name: 'Yes, clear history' }).click();
  await expect(page.getByText('Cleared 1 record')).toBeVisible();
  panel = await openDetails(page, files.scan.title);
  tab = await pickTab(page, panel, 'Auto-tag history');
  await expect(
    tab.locator('iframe').contentFrame().getByText('Auto-tag hasn’t tagged this document.'),
  ).toBeVisible();
  await expect(chipsOf(rowOf(page, files.scan.title))).toHaveText([files.scan.tag]);

  // Tidied away through the api.
  await ali.context.close();
  expect((await page.request.post(`/api/v1/plugins/${copy.name}/disable`)).status()).toBe(200);
  await deleteLeftovers(page.request, {
    titles: Object.values(files).map(({ title }) => title),
    tags: ['PDF', 'Text'],
  });
  for (const plugin of [autoTag, copy]) {
    expect((await page.request.delete(`/api/v1/plugins/${plugin.name}?data=delete`)).status()).toBe(
      204,
    );
  }
  await answer(await page.request.post(`/api/v1/memberships/${ali.membershipId}/deactivate`));
});
