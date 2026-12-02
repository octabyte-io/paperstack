import { invoicePdf } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, test } from '@playwright/test';
import {
  ai,
  aiAndOcrUninstalled,
  aiSectionIn,
  fakeAddress,
  fakeAnswers,
  ocrIsOn,
  suggested,
  suggestionRow,
} from './ai';
import { answer } from './api';
import { chooseFiles } from './choose-files';
import {
  deleteLeftovers,
  installAndTurnOn,
  openDocumentPage,
  openPlugins,
  openPluginSettings,
  rowOf,
  workerTimeout,
} from './plugins';
import { sidebarLink, signIn, signInOncePerFile, viewer } from './stack';

// The AI demo, on a stack whose api image carries AI built in and that runs the AI plugin's fake
// OpenAI-compatible AI server as a service the worker reaches, as `pnpm smoke`'s does
// (compose.smoke.yaml, scripts/smoke-ai.ts). With OCR, which AI needs, turned on through the api
// (Auto OCR off), Sara, the Owner, installs AI and turns it on,
// approving the scope it asks for; on its settings she picks "Other OpenAI-compatible server",
// types the fake's address and a key and saves, and the key never comes back to the page. She
// uploads a text invoice, and its "AI suggestions" section shows a title and a description. Vera,
// a Viewer, sees both suggestions but no button. Sara edits the title and Accepts it, and the
// document takes the new title; she Rejects the description. Runs before the upload tests (files
// run in name order), which start from an organization with no documents, so at the end it
// deletes its documents for good and uninstalls AI and OCR deleting their data, through the api.

signInOncePerFile();

/** The key Sara types: fresh each run, so nothing could hold it before. */
const apiKey = `sk-demo-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;

const titles = {
  uploaded: 'Northwind invoice',
  accepted: 'Invoice INV-2041, Northwind Supplies',
};

/** Deletes the demo's documents for good and uninstalls AI and OCR with their data. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  await deleteLeftovers(api, { titles: Object.values(titles), tags: [] });
  await aiAndOcrUninstalled(api);
}

test('Sara points AI at another server with a key that never comes back, gets a title and a description for a new invoice, accepts an edited title and rejects the description; Vera, a Viewer, sees them with no buttons', async ({
  page,
  browser,
}) => {
  test.setTimeout(5 * workerTimeout);
  await ocrIsOn(page.request);
  await openPlugins(page);
  await installAndTurnOn(page, ai);

  // Other server, the fake's address and a key, saved.
  let form = await openPluginSettings(page, ai);
  await form.getByLabel('Provider', { exact: true }).selectOption({
    label: 'Other OpenAI-compatible server',
  });
  await form.getByLabel('Server address', { exact: true }).fill(fakeAddress);
  await form.getByTestId('secret-field-apiKey').getByLabel('API key', { exact: true }).fill(apiKey);
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: `${ai.displayName} settings saved` }),
  ).toBeVisible();

  // After a reload, the key shows only as set, in no page and no answer. Every answer is read in
  // full: the reload comes once the page is quiet (it would cut the answers still coming in, whose
  // bodies then never arrive), and stays on the Settings tab.
  form = await openPluginSettings(page, ai);
  await page.waitForLoadState('networkidle');
  const bodies: Promise<string>[] = [];
  page.on('response', (response) => {
    bodies.push(response.text().catch(() => ''));
  });
  await page.reload();
  await expect(
    form.getByTestId('secret-field-apiKey').getByRole('button', { name: 'Replace' }),
  ).toBeVisible();
  expect(await page.content()).not.toContain(apiKey);
  const seen = await Promise.all(bodies);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((body) => body.includes(apiKey))).toEqual([]);

  // A new text invoice: its section shows the title and the description the AI suggested.
  await fakeAnswers({ answer: suggested });
  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${titles.uploaded}.pdf`, mimeType: 'application/pdf', buffer: invoicePdf() },
  ]);
  await expect(rowOf(page, titles.uploaded)).toHaveCount(1);
  const section = aiSectionIn(await openDocumentPage(page, titles.uploaded));
  await expect(suggestionRow(section, 'Title')).toContainText(suggested.title, {
    timeout: workerTimeout,
  });
  await expect(suggestionRow(section, 'Description')).toContainText(suggested.description);

  // Vera, a Viewer, in a browser of her own: both suggestions, and no button to decide them.
  const hersContext = await browser.newContext();
  const vera = await hersContext.newPage();
  await vera.goto('/sign-in');
  await signIn(vera, viewer);
  await expect(vera).toHaveURL('/');
  const hers = aiSectionIn(await openDocumentPage(vera, titles.uploaded));
  await expect(suggestionRow(hers, 'Title')).toContainText(suggested.title);
  await expect(suggestionRow(hers, 'Description')).toContainText(suggested.description);
  await expect(
    hers.getByText('People who can edit this document accept or reject suggestions.'),
  ).toBeVisible();
  await expect(hers.getByRole('button')).toHaveCount(0);
  await hersContext.close();

  // Sara edits the title and Accepts it: the document takes the new title.
  const title = suggestionRow(section, 'Title');
  await title.getByRole('button', { name: 'Edit' }).click();
  await title.getByRole('textbox', { name: 'Title' }).fill(titles.accepted);
  await title.getByRole('button', { name: 'Accept' }).click();
  await expect(suggestionRow(section, 'Title')).toContainText('Accepted by you');
  await expect(suggestionRow(section, 'Title')).toContainText('edited before accepting');
  await expect(page.getByRole('heading', { level: 1, name: titles.accepted })).toBeVisible();
  await page.goto('/');
  await expect(rowOf(page, titles.accepted)).toHaveCount(1);

  // And Rejects the description: struck through, the document's description left empty.
  const reopened = aiSectionIn(await openDocumentPage(page, titles.accepted));
  await expect(suggestionRow(reopened, 'Title')).toContainText('Accepted by you');
  const description = suggestionRow(reopened, 'Description');
  await description.getByRole('button', { name: 'Reject' }).click();
  await expect(description).toContainText('Rejected by you');
  await expect(description.locator('del')).toHaveText(suggested.description);
  const documentId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  const { description: kept } = await answer<{ description: string }>(
    await page.request.get(`/api/v1/documents/${documentId}`),
  );
  expect(kept).toBe('');

  await tidyUp(page.request);
});
