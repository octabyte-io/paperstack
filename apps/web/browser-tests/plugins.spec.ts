import { expect, type Page, test } from '@playwright/test';
import { joinedMembers, stampedTeammate } from './join';
import { openPluginMenu, pluginRow, takePluginStep } from './plugins';
import { owner, sidebarLink, signInOncePerFile } from './stack';

// The plugins demo, on a stack whose plugins folder holds the built Hello, "Too New" (needs
// PaperStack >=99) and "Broken" (an unreadable manifest), among others, as `pnpm smoke`'s does
// (scripts/smoke-plugins.ts). Sara, the Owner, opens Settings → Plugins: the strip says Too New
// doesn't fit and its row offers no Install, and Broken is in the "Can't be read" box. She installs
// Hello, turns it on through the approval pop-up, sees it Enabled, turns it off and uninstalls it,
// leaving Hello as she found it for smoke's own plugin steps; the audit log shows her four plugin
// entries. Ali, a Member, has no Plugins in Settings.

signInOncePerFile();

/** The Owner's name as a pattern, to find in a row's text. */
const ownerName = owner.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const menu = (page: Page) => page.getByRole('menu');
const helloPlugin = { name: 'hello', displayName: 'Hello' };

/** Picks `step` in Hello's ⋯ menu, then `action` in the pop-up titled `title`, which then closes. */
const takeHelloStep = (page: Page, step: { step: string; title: string; action: string }) =>
  takePluginStep(page, helloPlugin, step);

test('the Owner installs Hello, turns it on through the approval pop-up, off and uninstalls it, reading it all in the audit log; Too New and Broken stay put; a Member has no Plugins', async ({
  page,
  browser,
}) => {
  // Ali joins first, so the plugin entries are the newest in the audit log.
  const ali = stampedTeammate('Ali', String(Date.now()));
  const [joined] = await joinedMembers(page, browser, [ali]);
  if (!joined) throw new Error('Ali should have joined');

  await page.goto('/');
  await sidebarLink(page, 'Settings').click();
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Plugins', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/plugins');

  // Too New doesn't fit: the strip says why, and its menu offers no Install.
  await expect(page.getByRole('region', { name: 'Can’t run here' })).toContainText(
    /Too New needs PaperStack >=99, this is /,
  );
  const tooNewMenu = await openPluginMenu(page, { name: 'too-new', displayName: 'Too New' });
  await expect(tooNewMenu.getByRole('menuitem')).toHaveText(['Details']);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);

  // Broken's folder can't be read.
  await expect(page.getByRole('region', { name: 'Can’t be read' })).toContainText('broken');

  // Hello: install, then turn on through the approval pop-up, which asks for documents:read.
  const hello = pluginRow(page, 'hello');
  await expect(hello).toContainText('Not installed');
  await takeHelloStep(page, { step: 'Install…', title: 'Install Hello?', action: 'Install' });
  await expect(hello).toContainText('Installed');
  await (
    await openPluginMenu(page, helloPlugin)
  )
    .getByRole('menuitem', { name: 'Turn on…' })
    .click();
  const approval = page.getByRole('dialog', { name: 'Turn on Hello?' });
  await expect(approval.getByRole('region', { name: 'It can see' })).toContainText(
    'documents:read',
  );
  await approval.getByRole('button', { name: 'Approve and turn on' }).click();
  await expect(approval).toHaveCount(0);
  await expect(hello).toContainText('Enabled');

  // Off, then uninstalled: available again.
  await takeHelloStep(page, { step: 'Turn off…', title: 'Turn off Hello?', action: 'Turn off' });
  await expect(hello).toContainText('Installed');
  await takeHelloStep(page, { step: 'Uninstall…', title: 'Uninstall Hello?', action: 'Uninstall' });
  await expect(hello).toContainText('Not installed');

  // The audit log, newest first, shows her four plugin entries about Hello.
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Audit log', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/audit-log');
  const entries = page.getByRole('table', { name: 'Audit log' }).locator('[data-entry]');
  await expect(entries.nth(3)).toBeVisible();
  for (const [index, activity] of [
    'Uninstalled a plugin',
    'Turned off a plugin',
    'Turned on a plugin',
    'Installed a plugin',
  ].entries()) {
    await expect(entries.nth(index)).toHaveText(new RegExp(`${ownerName}.*${activity}.*Hello`));
  }

  // Ali, a Member, has no Plugins in Settings, and its address shows "no access".
  const { them, theirs } = joined;
  await them.goto('/settings/plugins');
  await expect(them).toHaveURL('/settings/plugins');
  await expect(them.getByText("You don't have access to this page")).toBeVisible();
  await expect(them.getByRole('link', { name: 'Plugins', exact: true })).toHaveCount(0);
  await theirs.close();
});
