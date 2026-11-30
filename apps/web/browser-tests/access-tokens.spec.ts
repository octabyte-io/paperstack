import { expect, test } from '@playwright/test';
import { makeAccessToken } from './access-tokens';
import { joinWithLink } from './join';
import { latestEmailTo, mailpitUrl, noMailpit } from './mailpit';
import { owner, signIn } from './stack';

// The access tokens demo, through the whole stack. Only on a stack whose email goes to a Mailpit
// (see mailpit.ts): the revoked token's person is emailed.

test(
  'a Member makes a read-only token for a script; the Owner revokes it and the script is refused',
  { tag: '@email' },
  async ({ page, browser, request }) => {
    test.skip(mailpitUrl === undefined, noMailpit);
    // A new person each run, so the emails found are this run's.
    const run = String(Date.now());
    const ali = { email: `ali-${run}@example.com`, name: `Ali ${run.slice(-4)}` };

    // Sara, the Owner, invites Ali, who joins as a Member.
    await page.goto('/sign-in');
    await signIn(page);
    await expect(page).toHaveURL('/');
    await page.goto('/team');
    await page.getByText('+ Invite someone by email').click();
    await page.getByRole('textbox', { name: 'Email' }).fill(ali.email);
    await page.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(page.getByText(`Invite sent to ${ali.email}`)).toBeVisible();
    let link = '';
    await expect
      .poll(async () => {
        link =
          /\S+\/invite#[\w-]{43}/.exec((await latestEmailTo(ali.email))?.Text ?? '')?.[0] ?? '';
        return link;
      })
      .not.toBe('');
    const { them, theirs } = await joinWithLink(browser, link, ali);

    // Ali makes "Backup script" with documents:read for 30 days, re-typing his password.
    const token = await makeAccessToken(them, {
      name: 'Backup script',
      scopes: ['documents:read'],
      expiry: '30 days',
      password: 'paper boats float well',
    });
    const row = them.locator('[data-token]').filter({ hasText: 'Backup script' });
    await expect(row).toContainText('documents:read');
    await expect(row).toContainText('Never used');

    // His script reads the documents with it, and is refused a write.
    const asScript = { Authorization: `Bearer ${token}` };
    const read = await request.get('/api/v1/documents', { headers: asScript });
    expect(read.status()).toBe(200);
    const write = await request.post('/api/v1/folders', {
      headers: asScript,
      data: { name: 'Not allowed' },
    });
    expect(write.status()).toBe(403);
    expect(await write.json()).toMatchObject({ code: 'insufficient_scope' });

    // He renames it, and its last use shows.
    await expect(async () => {
      await them.reload();
      await expect(row).not.toContainText('Never used', { timeout: 1000 });
    }).toPass();
    const panel = them.getByRole('dialog', { name: 'Access token Backup script' });
    await expect(async () => {
      await row.click();
      await expect(panel).toBeVisible({ timeout: 1000 });
    }).toPass();
    await panel.getByRole('textbox', { name: 'Name' }).fill('Nightly backup');
    await panel.getByRole('button', { name: 'Rename' }).click();
    const renamed = them.locator('[data-token]').filter({ hasText: 'Nightly backup' });
    await expect(renamed).toBeVisible();
    await expect(renamed).not.toContainText('Never used');

    // Sara finds it in Settings → Access tokens under Ali, and revokes it.
    await page.goto('/settings/access-tokens');
    const alisRow = page
      .getByRole('rowgroup', { name: `${ali.name}’s tokens` })
      .locator('[data-token]')
      .filter({ hasText: 'Nightly backup' });
    const herPanel = page.getByRole('dialog', { name: 'Access token Nightly backup' });
    await expect(async () => {
      await alisRow.click();
      await expect(herPanel).toBeVisible({ timeout: 1000 });
    }).toPass();
    await herPanel.getByRole('button', { name: 'Revoke…' }).click();
    await herPanel.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(alisRow).toHaveAttribute('data-ended', 'true');

    // Ali is emailed, his script is refused, and his row is greyed.
    await expect
      .poll(async () => (await latestEmailTo(ali.email))?.Subject)
      .toBe('Your PaperStack access token was revoked');
    const refused = await request.get('/api/v1/documents', { headers: asScript });
    expect(refused.status()).toBe(401);
    expect(refused.headers()['www-authenticate']).toMatch(/^Bearer /);
    await them.reload();
    await expect(renamed).toHaveAttribute('data-ended', 'true');
    await expect(renamed).toContainText(`Revoked by ${owner.name}`);
    await theirs.close();
  },
);
