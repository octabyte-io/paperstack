import { hugeHeaderPng } from '@paperstack/config/test-files';
import { type APIRequestContext, expect, test } from '@playwright/test';
import { answer } from './api';
import { joinedMembers, stampedTeammate } from './join';
import { deleteLeftovers, installAndTurnOn, openPlugins, workerTimeout } from './plugins';
import { owner, signInOncePerFile } from './stack';

// The Settings → System demo, on a stack whose plugins folder holds the built "Auto-tag by file
// type", as `pnpm smoke`'s does. Sara, the Owner, uploads a picture whose header claims 400 million
// pixels, over the thumbnail pixel limit, so its thumbnail gives up for good (a PDF with a giant
// page still gets one: the page is drawn at the thumbnail's size). She opens /status and lands on
// Settings → System, everything running; the red box counts it in "N failed in Thumbnails", and
// "See and retry" opens the failed items in a floating panel from the right: the document's title,
// "Gave up for good", the reason and Retry. Retry says "Retrying …", the item leaves, and the audit
// log shows the retry; after "Check again" the thumbnail has given up again, back under Failed. The
// Auto-tag row opens its Jobs in Settings → Plugins. Ali, a Member, keeps the open /status page and
// has no System item. At the end the document, the tag Auto-tag gave it and Auto-tag itself are
// deleted through the api, so later files find none of them.

signInOncePerFile();

const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const title = 'System demo huge picture';

/** How many thumbnails have failed and are still kept, as Settings → System counts them. */
async function failedThumbnails(api: APIRequestContext): Promise<number | null> {
  const { queues } = await answer<{ queues: { queue: string; failed: number | null }[] }>(
    await api.get('/api/v1/system/queues'),
  );
  return queues.find(({ queue }) => queue === 'thumbnails')?.failed ?? null;
}

test('Sara sees the failed thumbnail on Settings → System, retries it from the floating panel, and finds the retry in the audit log; Ali keeps the open status page', async ({
  page,
  browser,
}) => {
  test.setTimeout(6 * workerTimeout);
  const ali = stampedTeammate('Ali', String(Date.now()));
  const [joined] = await joinedMembers(page, browser, [ali]);
  if (!joined) throw new Error('Ali should have joined');
  await openPlugins(page);
  await installAndTurnOn(page, autoTag);

  // The huge picture's thumbnail gives up for good in the worker.
  const before = (await failedThumbnails(page.request)) ?? 0;
  const file = { name: `${title}.png`, mimeType: 'image/png', buffer: await hugeHeaderPng() };
  await answer(await page.request.post('/api/v1/documents', { multipart: { file } }));
  await expect
    .poll(() => failedThumbnails(page.request), { timeout: workerTimeout })
    .toBe(before + 1);

  // /status sends the Owner on to Settings → System.
  await page.goto('/status');
  await expect(page).toHaveURL('/settings/system');
  await expect(page.getByRole('heading', { name: 'System', exact: true })).toBeVisible();
  await expect(page.getByText('Everything is running')).toBeVisible();
  const box = page.getByRole('region', { name: /needs? you$/u });
  await expect(box).toContainText(`${String(before + 1)} failed in Thumbnails`);

  // "See and retry" opens the failed items from the right.
  await box.getByRole('button', { name: 'See and retry' }).click();
  const panel = page.getByRole('dialog', { name: 'Failed · Thumbnails' });
  const item = panel.getByRole('listitem').filter({ hasText: title });
  await expect(item).toContainText('Gave up for good');
  await expect(item).toContainText(/Version v1 · 1 try · /u);
  await expect(item.locator('pre')).not.toBeEmpty();
  await item.getByRole('button', { name: `Retry ${title}` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Retrying' })).toContainText(
    `Retrying “${title}”`,
  );
  await expect(item).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close failed items' }).click();

  // The audit log names the retry.
  await page.goto('/settings/audit-log');
  const retried = page.getByRole('row').filter({ hasText: 'Retried a version’s thumbnail' });
  await expect(retried.first()).toContainText(owner.name);
  await expect(retried.first()).toContainText(title);

  // The page is a snapshot: after Check again the retried thumbnail has given up again.
  await page.goto('/settings/system');
  await expect
    .poll(
      async () => {
        await page.getByRole('link', { name: 'Check again' }).click();
        return page
          .locator('[data-queue="thumbnails"]')
          .innerText()
          .then((text) => text.includes(String(before + 1)));
      },
      { timeout: workerTimeout },
    )
    .toBe(true);

  // The Auto-tag row links to the Commands & jobs tab of its page in Settings → Plugins.
  const autoTagRow = page.locator(`[data-plugin="${autoTag.name}"]`);
  await autoTagRow.getByRole('link', { name: autoTag.displayName, exact: true }).click();
  await expect(page).toHaveURL(`/settings/plugins/${autoTag.name}?tab=jobs`);
  await expect(
    page.getByRole('main').getByRole('tabpanel', { name: 'Commands & jobs' }),
  ).toContainText('Jobs');

  // Ali, a Member, keeps the open status page and has no System item.
  const { them, theirs } = joined;
  await them.goto('/status');
  await expect(them).toHaveURL('/status');
  await expect(them.getByText('tell the Owner or an Admin')).toBeVisible();
  await them.goto('/settings');
  await expect(them.getByRole('link', { name: 'System', exact: true })).toHaveCount(0);
  await theirs.close();

  // Auto-tag tagged the picture Image.
  await deleteLeftovers(page.request, { titles: [title], tags: ['Image'] });
  expect((await page.request.post(`/api/v1/plugins/${autoTag.name}/disable`)).status()).toBe(200);
  expect((await page.request.delete(`/api/v1/plugins/${autoTag.name}?data=delete`)).status()).toBe(
    204,
  );
});
