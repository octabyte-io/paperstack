import { invoicePdf } from '@paperstack/config/test-files';
import { expect, type Locator, test } from '@playwright/test';
import {
  aiAndOcrUninstalled,
  aiIsOn,
  aiSectionIn,
  fakeAnswers,
  ocrIsOn,
  suggestedWithTags,
  suggestionRow,
} from './ai';
import { answer, type Named } from './api';
import { chooseFiles } from './choose-files';
import { deleteLeftovers, openDocumentPage, rowOf, workerTimeout } from './plugins';
import { sidebarLink, signInOncePerFile } from './stack';

// The AI tags demo, on the same stack as the AI demo (plugin-ai.spec.ts): with OCR on and Auto
// OCR off, AI on and pointed at the fake AI server, and the tags "invoice" (red) and "acme"
// (green) made, all through the api, Ali uploads a text invoice. Its "AI suggestions" section
// shows "invoice" and "acme" as chips in their colours, and "Q3-2026" as a dashed "new" chip. He
// accepts "invoice" and "acme" and rejects "Q3-2026": the Added and Not added lines show them, and
// a note with Undo says what he did last. The document list filtered by "invoice" shows the
// document, and no tag "Q3-2026" was made. Accept all, the lock and Undo itself stay in the
// plugin's own tests. Runs before the upload tests (files run in name order), which start from an
// organization with no documents and no plugins on, so at the end it deletes its document and
// tags for good and uninstalls AI and OCR deleting their data, through the api.

signInOncePerFile();

const title = 'Acme invoice Q3';

/** The organization's tags this demo leaves behind if nothing tidies them. */
const tagNames = ['invoice', 'acme', 'Q3-2026'];

/** The chip of the waiting tag suggestion `name` in the section's Tags `row`. */
const chipOf = (row: Locator, name: string) =>
  row.getByRole('list', { name: 'Suggested tags' }).getByRole('listitem').filter({ hasText: name });

/**
 * The red, green and blue of `chip`'s text colour as the browser drew it, each from 0 to 1, and its
 * border's style.
 */
async function drawn(chip: Locator): Promise<{ rgb: number[]; border: string }> {
  const { color, borderStyle } = await chip.evaluate((element) => {
    const style = getComputedStyle(element);
    return { color: style.color, borderStyle: style.borderTopStyle };
  });
  const numbers = (color.match(/[\d.]+/gu) ?? []).map(Number);
  // "rgb(…)" counts to 255; "color(srgb …)" to 1.
  const scale = color.startsWith('rgb') ? 255 : 1;
  return { rgb: numbers.slice(0, 3).map((part) => part / scale), border: borderStyle };
}

test('Ali’s new invoice gets the existing tags “invoice” and “acme” in their colours and a new “Q3-2026”; he accepts the two and rejects the new one, which is never made', async ({
  page,
}) => {
  test.setTimeout(4 * workerTimeout);
  await deleteLeftovers(page.request, { titles: [title], tags: tagNames });
  const invoiceTag = await answer<Named>(
    await page.request.post('/api/v1/tags', { data: { name: 'invoice', color: 'red' } }),
  );
  await answer(await page.request.post('/api/v1/tags', { data: { name: 'acme', color: 'green' } }));
  await ocrIsOn(page.request);
  await aiIsOn(page.request, 'sk-demo-tags-9b3d71');
  await fakeAnswers({ answer: suggestedWithTags });

  await sidebarLink(page, 'Documents').click();
  await expect(page).toHaveURL('/');
  await chooseFiles(page.getByRole('button', { name: 'Upload to Documents' }), [
    { name: `${title}.pdf`, mimeType: 'application/pdf', buffer: invoicePdf() },
  ]);
  await expect(rowOf(page, title)).toHaveCount(1);
  const section = aiSectionIn(await openDocumentPage(page, title));

  // "invoice" and "acme" in their own colours; "Q3-2026" dashed and marked new.
  const tags = suggestionRow(section, 'Tags');
  await expect(chipOf(tags, 'Q3-2026')).toBeVisible({ timeout: workerTimeout });
  await expect(tags.getByRole('list', { name: 'Suggested tags' }).getByRole('listitem')).toHaveText(
    [/^invoice/u, /^acme/u, /^Q3-2026new/u],
  );
  const red = await drawn(chipOf(tags, 'invoice'));
  const green = await drawn(chipOf(tags, 'acme'));
  const fresh = await drawn(chipOf(tags, 'Q3-2026'));
  expect([red.border, green.border, fresh.border]).toEqual(['solid', 'solid', 'dashed']);
  expect(red.rgb[0]).toBeGreaterThan(red.rgb[1] ?? 1);
  expect(green.rgb[1]).toBeGreaterThan(green.rgb[0] ?? 1);

  // ✓ invoice, ✓ acme, × Q3-2026: each waits for the one before to move to its line.
  await tags.getByRole('button', { name: 'Accept tag invoice' }).click();
  await expect(tags.getByRole('group', { name: 'Added' })).toHaveText('Added:invoice');
  await tags.getByRole('button', { name: 'Accept tag acme' }).click();
  await expect(tags.getByRole('group', { name: 'Added' })).toHaveText('Added:invoiceacme');
  await tags.getByRole('button', { name: 'Reject tag Q3-2026' }).click();
  await expect(tags.getByRole('group', { name: 'Not added' })).toHaveText('Not added:Q3-2026');
  await expect(tags.getByRole('list', { name: 'Suggested tags' })).toHaveCount(0);
  const note = page.getByRole('status').filter({ hasText: "Rejected 'Q3-2026'" });
  await expect(note).toBeVisible();
  await expect(note.getByRole('button', { name: 'Undo' })).toBeVisible();

  // The list filtered by "invoice" shows the document; no tag "Q3-2026" was made.
  await page.goto(`/?tag=${invoiceTag.id}`);
  await expect(rowOf(page, title)).toHaveCount(1);
  const { items: made } = await answer<{ items: Named[] }>(
    await page.request.get(`/api/v1/tags?name=${encodeURIComponent('Q3-2026')}`),
  );
  expect(made).toEqual([]);

  await deleteLeftovers(page.request, { titles: [title], tags: tagNames });
  await aiAndOcrUninstalled(page.request);
});
