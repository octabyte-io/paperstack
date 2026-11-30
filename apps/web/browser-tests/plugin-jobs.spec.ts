import { realPdf, sheetFile, solidPng, textFile, wordFile } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { answer } from './api';
import { joinedMembers, stampedTeammate } from './join';
import {
  deleteLeftovers,
  installAndTurnOn,
  expectTags,
  openPluginMenu,
  openPlugins,
  pluginRow,
  rowOf,
  workerTimeout,
} from './plugins';
import { owner, sidebarLink, signInOncePerFile } from './stack';

// The plugin jobs demo, on a stack whose plugins folder holds the built "Auto-tag by file type", as
// `pnpm smoke`'s does (scripts/smoke-plugins.ts). Five documents of five file types are uploaded
// through the api while Auto-tag isn't there, so none gets a tag. Sara, the Owner, installs it and
// turns it on, opens its details and clicks "Tag existing documents" under Commands; the "are you sure?" pop-up
// asks, she clicks Run, and the button shows "Running…". The run ends finished in the Jobs table,
// its details open in a floating panel from the right (Finished, started by her, 5 done), and
// each document carries the tag of its type. Ali, a Member, gets no Plugins page and so no
// Commands, and the api refuses him the command. Runs before the upload tests (files run in name
// order), which start from an organization with no documents, so at the end it deletes its
// documents and tags for good and uninstalls the plugin deleting its data
// (so no Kept row is left), through the api.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const command = 'Tag existing documents';
/** How its runs read: by its job's label, whoever started them. */
const jobLabel = 'Tag by file type';

/** Each demo document's title and the tag its type gets. */
const documents = [
  { title: 'Jobs demo invoice', tag: 'PDF' },
  { title: 'Jobs demo photo', tag: 'Image' },
  { title: 'Jobs demo letter', tag: 'Word' },
  { title: 'Jobs demo budget', tag: 'Spreadsheet' },
  { title: 'Jobs demo notes', tag: 'Text' },
] as const;

/**
 * Uploads the five documents through the api (the upload panel of the documents list would stay
 * open over the plugins page's buttons).
 */
async function uploadDocuments(api: APIRequestContext): Promise<void> {
  const [invoice, photo, letter, budget, notes] = documents;
  const files = [
    { name: `${invoice.title}.pdf`, mimeType: 'application/pdf', buffer: realPdf(3072) },
    {
      name: `${photo.title}.png`,
      mimeType: 'image/png',
      buffer: await solidPng(120, 120, '#3366ff'),
    },
    {
      name: `${letter.title}.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: wordFile(),
    },
    {
      name: `${budget.title}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: sheetFile(),
    },
    { name: `${notes.title}.txt`, mimeType: 'text/plain', buffer: textFile('txt') },
  ];
  for (const file of files)
    await answer(await api.post('/api/v1/documents', { multipart: { file } }));
}

/** Deletes the demo's documents for good, its tags and the plugin, so later files find none of them. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, {
    titles: documents.map(({ title }) => title),
    tags: documents.map(({ tag }) => tag),
  });
  expect((await api.post(`/api/v1/plugins/${autoTag.name}/disable`)).status()).toBe(200);
  expect((await api.delete(`/api/v1/plugins/${autoTag.name}?data=delete`)).status()).toBe(204);
}

test('Sara turns Auto-tag on late and clicks Tag existing documents: after the are-you-sure it runs, ends finished with its details in a floating panel, and every document has its tag; a Member gets no Commands', async ({
  page,
  browser,
}) => {
  test.setTimeout(6 * workerTimeout);
  const ali = stampedTeammate('Ali', String(Date.now()));
  const [joined] = await joinedMembers(page, browser, [ali]);
  if (!joined) throw new Error('Ali should have joined');

  await uploadDocuments(page.request);

  // Installed and turned on only now, so the documents are already there, untagged.
  await openPlugins(page);
  const row = pluginRow(page, autoTag.name);
  await expect(row).toContainText('Not installed');
  await installAndTurnOn(page, autoTag);

  // Its details: the command under Commands, asking before it runs.
  await (await openPluginMenu(page, autoTag)).getByRole('menuitem', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: `Details for ${autoTag.displayName}` });
  await expect(details).toContainText('Commands');
  await expect(details).toContainText('Tags every document already here by its file type');
  const button = details.getByRole('button', { name: command, exact: true });
  await button.click();
  const sure = page.getByRole('alertdialog', { name: /^Every document already here gets the tag/ });
  await expect(sure).toContainText('This can take a while for a big library.');
  await sure.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(sure).toHaveCount(0);

  // Running…, greyed out, then finished in the Jobs table.
  await expect(details.getByText(/^Running…/)).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(details.getByText(/^Last run: finished, /)).toBeVisible({
    timeout: workerTimeout,
  });
  await expect(button).toBeEnabled();
  const pastRuns = details.getByRole('table', { name: 'Past runs' });
  await expect(pastRuns.getByRole('row').nth(1)).toContainText(/Tag by file type.*Finished/);

  // Its details in a floating panel from the right.
  await pastRuns.getByRole('button', { name: `Details of this run of ${jobLabel}` }).click();
  const run = page.getByRole('dialog', { name: `Details of this run of ${jobLabel}` });
  await expect(run).toContainText('Finished');
  await expect(run).toContainText(new RegExp(`Started by\\s*${owner.name}`));
  await expect(run).toContainText(/5 of 5 done/);
  await expect(run.getByText('Failed items')).toHaveCount(0);
  await run.getByRole('button', { name: 'Close run details' }).click();
  await expect(run).toHaveCount(0);

  // Every document now has the tag of its type.
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  for (const { title, tag } of documents) await expectTags(page, rowOf(page, title), [tag]);

  // Ali, a Member, has no Plugins page, so no Commands, and the api refuses him the command.
  const { them, theirs } = joined;
  await them.goto('/settings/plugins');
  await expect(them.getByText("You don't have access to this page")).toBeVisible();
  await expect(them.getByText('Commands')).toHaveCount(0);
  await expect(them.getByRole('button', { name: command })).toHaveCount(0);
  expect(
    (await them.request.post(`/api/v1/plugins/${autoTag.name}/commands/tag-existing/run`)).status(),
  ).toBe(403);
  await theirs.close();

  await tidyUp(page.request);
});
