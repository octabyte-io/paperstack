import { textPdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, type Locator, test } from '@playwright/test';
import { answer, tagNamed } from './api';
import {
  installAndTurnOn,
  openDocumentPage,
  openPluginMenu,
  openPlugins,
  pluginRow,
  workerTimeout,
} from './plugins';
import { signIn, signInOncePerFile, viewer } from './stack';

// The sandboxed plugin screen demo, on a stack whose plugins folder holds the built community
// "Word count" example (not official: its one document page section runs in a sandboxed frame), as
// `pnpm smoke`'s does (scripts/smoke-plugins.ts). Sara, the Owner, turns it on through the
// approval pop-up and sees it isn't official. On an uploaded PDF's page the "Word count" section
// shows as many words as the PDF's file text holds; the system turning dark switches the frame to
// dark without reloading it; a Viewer sees the same count. A document moved into a limited folder
// while the section reads its text says Word count can't see it, even to the Owner. Turned off
// behind both pages' backs, Sara's next change to the document has the section read again, which
// is refused: the section goes with "Word count was turned off"; the Viewer's goes once their tab
// gets focus back. Runs before the upload tests (files run in name order), which start from an
// organization with no documents, so it deletes its documents, folder and tag for good and
// uninstalls Word count, deleting its data, through the api.

signInOncePerFile();

const wordCount = { name: 'word-count', displayName: 'Word count' };

const titles = { report: 'Word count report', hidden: 'Word count hidden' };

/** Uploads the two-page text PDF titled `title` through the api, answering its id. */
async function uploadPdf(api: APIRequestContext, title: string): Promise<string> {
  const { id } = await answer<{ id: string }>(
    await api.post('/api/v1/documents', {
      multipart: { file: { name: `${title}.pdf`, mimeType: 'application/pdf', buffer: textPdf() } },
    }),
  );
  return id;
}

/** How many words the file text of document `id` holds, once the worker has read it. */
async function wordsRead(api: APIRequestContext, id: string): Promise<number> {
  let text = '';
  await expect(async () => {
    const read = await answer<{ state: string; text: string }>(
      await api.get(`/api/v1/documents/${id}/text`),
    );
    expect(read.state).toBe('read');
    text = read.text;
  }).toPass({ timeout: workerTimeout });
  const pieces = new Intl.Segmenter('en', { granularity: 'word' }).segment(text);
  return [...pieces].filter((piece) => piece.isWordLike).length;
}

/** The "Word count" section on a document page (`main`, its main part). */
const sectionIn = (main: Locator) => main.getByRole('region', { name: wordCount.displayName });

/** What the section's sandboxed frame shows. */
const frameOf = (main: Locator) => sectionIn(main).locator('iframe').contentFrame();

test('Sara turns Word count on and sees it isn’t official; on a PDF its sandboxed section counts the file text’s words, follows dark mode without reloading, shows a Viewer the same count, can’t see a limited-folder document, and goes once it is turned off', async ({
  page,
  browser,
}) => {
  test.setTimeout(5 * workerTimeout);
  const reportId = await uploadPdf(page.request, titles.report);
  const words = await wordsRead(page.request, reportId);
  expect(words).toBeGreaterThan(0);

  // Turned on through the approval pop-up: not official, on its row and its page.
  await openPlugins(page);
  await installAndTurnOn(page, wordCount);
  await expect(pluginRow(page, wordCount.name)).not.toContainText('Official');
  await (await openPluginMenu(page, wordCount)).getByRole('menuitem', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: `Details for ${wordCount.displayName}` });
  await expect(details).toBeVisible();
  await expect(details).not.toContainText('Official');
  await details.getByRole('button', { name: 'Close details' }).click();

  // On the PDF, in light mode: the section counts the words its file text holds.
  await page.emulateMedia({ colorScheme: 'light' });
  const panel = await openDocumentPage(page, titles.report);
  const frame = frameOf(panel);
  await expect(frame.getByText(`${String(words)} words`, { exact: true })).toBeVisible({
    timeout: workerTimeout,
  });
  await expect(frame.locator('html')).not.toHaveClass(/\bdark\b/);

  // The system turns dark: the same frame page follows, never loaded again.
  await frame.locator('html').evaluate(() => {
    Reflect.set(window, 'loadedOnce', true);
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(frame.locator('html')).toHaveClass(/\bdark\b/);
  expect(
    await frame.locator('html').evaluate((): unknown => Reflect.get(window, 'loadedOnce')),
  ).toBe(true);

  // A Viewer, in a browser of their own, sees the same count.
  const theirs = await browser.newContext();
  const them = await theirs.newPage();
  await them.goto('/sign-in');
  await signIn(them, viewer);
  await expect(them).toHaveURL('/');
  const theirPanel = await openDocumentPage(them, titles.report);
  await expect(
    frameOf(theirPanel).getByText(`${String(words)} words`, { exact: true }),
  ).toBeVisible({ timeout: workerTimeout });

  // A document moved into a limited folder while the section reads its text: Word count can't see
  // it, though Sara, the Owner, can.
  const hiddenId = await uploadPdf(page.request, titles.hidden);
  const folder = await answer<{ id: string }>(
    await page.request.post('/api/v1/folders', {
      data: { name: `Word count limited ${String(Date.now())}`, parentId: null },
    }),
  );
  await answer(
    await page.request.put(`/api/v1/folders/${folder.id}/access/limited`, {
      data: { limited: true },
    }),
  );
  let moved: () => void = () => undefined;
  const textAsked = new Promise<void>((resolve) => {
    moved = resolve;
  });
  await page.route(`**/api/v1/documents/${hiddenId}/text`, async (route) => {
    await answer(
      await page.request.patch(`/api/v1/documents/${hiddenId}`, { data: { folderId: folder.id } }),
    );
    moved();
    await route.continue();
  });
  const hiddenPanel = await openDocumentPage(page, titles.hidden);
  await textAsked;
  await expect(
    frameOf(hiddenPanel).getByText(
      'Word count can’t see this document: it is limited, or in a limited folder.',
    ),
  ).toBeVisible();
  await page.unroute(`**/api/v1/documents/${hiddenId}/text`);

  // Turned off behind both pages' backs. Sara tags the PDF: the section reads its text again, is
  // refused, and goes with the note that Word count was turned off.
  const reportPanel = await openDocumentPage(page, titles.report);
  await expect(frameOf(reportPanel).getByText(`${String(words)} words`)).toBeVisible();
  const tag = await tagNamed(page.request, 'Word count checked');
  expect((await page.request.post(`/api/v1/plugins/${wordCount.name}/disable`)).status()).toBe(200);
  const tags = reportPanel.getByRole('region', { name: 'Tags' });
  await tags.getByRole('combobox', { name: 'Add a tag' }).fill('Word count');
  await tags.getByRole('option', { name: tag.name, exact: true }).click();
  await expect(page.getByText(`${wordCount.displayName} was turned off`)).toBeVisible();
  await expect(sectionIn(reportPanel)).toHaveCount(0);

  // The Viewer's tab gets focus back: their section is gone too.
  await expect(sectionIn(theirPanel)).toBeVisible();
  await them.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(sectionIn(theirPanel)).toHaveCount(0);
  await theirs.close();

  for (const id of [reportId, hiddenId]) {
    expect((await page.request.delete(`/api/v1/documents/${id}`)).status()).toBe(204);
    expect((await page.request.delete(`/api/v1/trash/${id}`)).status()).toBe(204);
  }
  expect((await page.request.delete(`/api/v1/folders/${folder.id}`)).status()).toBe(204);
  expect((await page.request.delete(`/api/v1/tags/${tag.id}`)).status()).toBe(204);
  expect(
    (await page.request.delete(`/api/v1/plugins/${wordCount.name}?data=delete`)).status(),
  ).toBe(204);
});
