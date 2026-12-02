import { invoicePhotoJpg } from '@paperstack/config/test-files';
import { expect, test } from '@playwright/test';
import {
  aiAndOcrUninstalled,
  aiIsOn,
  aiSectionIn,
  fakeAnswers,
  ocr,
  ocrIsOn,
  suggested,
  suggestionRow,
} from './ai';
import { chooseFiles } from './choose-files';
import { deleteLeftovers, openDocumentPage, rowOf, workerTimeout } from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The AI on scans demo, on the same stack as the AI demo (plugin-ai.spec.ts): with OCR on and Auto
// OCR off, and AI on and pointed at the fake AI server, all through the api, Ali uploads a photo
// of the INV-2041 invoice. Its "AI suggestions" section says it has no words yet, with no spinner
// and no button. He presses "Run OCR" in the OCR section; the AI section, which keeps checking,
// shows "Working on it…" while the fake takes a few seconds to answer, then the title and the
// description it suggested. New versions, restores and "Suggest again" stay in the plugin's own
// tests. Runs before the upload tests (files run in name order), which start from an organization
// with no documents and no plugins on, so at the end it deletes its documents for good and
// uninstalls AI and OCR deleting their data, through the api.

signInOncePerFile();

const title = 'Invoice photo';

/** How long the fake waits before it answers: longer than the section’s 3 seconds between checks. */
const answersAfterMs = 4_000;

/** How long OCR may take to read the photo, then AI to start on its words. */
const readingTimeout = 2 * workerTimeout;

test('Ali’s invoice photo has no words yet for AI, then after “Run OCR” the AI works on it and suggests a title and a description', async ({
  page,
}) => {
  test.setTimeout(5 * workerTimeout);
  await ocrIsOn(page.request);
  await aiIsOn(page.request, 'sk-demo-scans-5c0e2a');
  await fakeAnswers({ answer: suggested, afterMs: answersAfterMs });

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${title}.jpg`, mimeType: 'image/jpeg', buffer: await invoicePhotoJpg() },
  ]);
  await expect(rowOf(page, title)).toHaveCount(1);
  const panel = await openDocumentPage(page, title);

  // No words yet: no spinner and no Suggest, the same for everyone.
  const section = aiSectionIn(panel);
  await expect(section.getByText('No words yet.')).toBeVisible({ timeout: workerTimeout });
  await expect(section).toContainText('The AI starts by itself when OCR reads this file');
  await expect(section.getByText('Working on it…')).toHaveCount(0);
  await expect(section.getByRole('button')).toHaveCount(0);

  // "Run OCR" in the OCR section: the AI section moves on by itself.
  await panel
    .getByRole('region', { name: ocr.displayName, exact: true })
    .getByRole('button', { name: 'Run OCR' })
    .click();
  await expect(section.getByRole('status').filter({ hasText: 'Working on it…' })).toBeVisible({
    timeout: readingTimeout,
  });
  await expect(suggestionRow(section, 'Title')).toContainText(suggested.title, {
    timeout: workerTimeout,
  });
  await expect(suggestionRow(section, 'Description')).toContainText(suggested.description);
  await expect(section.getByText('No words yet.')).toHaveCount(0);

  await deleteLeftovers(page.request, { titles: [title], tags: [] });
  await aiAndOcrUninstalled(page.request);
});
