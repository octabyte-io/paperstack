import { olderAutoTagVersion } from '@paperstack/config/older-plugin';
import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';
import { answer } from './api';
import {
  openPluginMenu,
  openPlugins,
  pluginRow,
  stepTimeout,
  takePluginStep,
  type ShownPlugin,
} from './plugins';
import { signInOncePerFile } from './stack';

// The plugins-that-need-plugins demo, on a stack whose plugins folder holds the built Hello, the
// older Auto-tag by file type (0.9.0, until smoke's restart), the built "File PDFs into a folder"
// (needs Auto-tag >=1.0.0) and the test-only "Needs Hello" (needs Hello >=1.0.0), as `pnpm smoke`'s
// does (scripts/smoke-plugins.ts). Sara, the Owner, installs File PDFs into a folder: turning it on
// is refused in a pop-up in the api's words, naming Auto-tag >=1.0.0 with "0.9.0 is here", and
// Auto-tag's name there opens its details. Then Needs Hello: its "Ready to run?" checklist installs
// Hello, turning it on is refused while Hello is off, and once the checklist turns Hello on it turns
// on. Turning Hello off warns by name, and on confirming Needs Hello shows "Needs Hello >=1.0.0";
// uninstalling Hello is refused; turning Hello back on brings Needs Hello back. Every plugin it
// touches is left as it found it (not installed), through the api, even when a step fails, so the
// later plugin files (Settings check, the Hello demo) and smoke's own steps find them untouched.

signInOncePerFile();

const pdfFolder = { name: 'pdf-folder', displayName: 'File PDFs into a folder' };
const autoTag = { name: 'auto-tag', displayName: 'Auto-tag by file type' };
const hello = { name: 'hello', displayName: 'Hello' };
const needsHello = { name: 'needs-hello', displayName: 'Needs Hello' };

/** The plugins this file installs, dependents first, so each is off and free to go in turn. */
const touched = [needsHello, pdfFolder, hello];

/** The plugin `name` as `GET /api/v1/plugins` lists it. */
async function stateOf(api: APIRequestContext, name: string): Promise<string | undefined> {
  const { plugins } = await answer<{ plugins: { name: string; state: string }[] }>(
    await api.get('/api/v1/plugins'),
  );
  return plugins.find((plugin) => plugin.name === name)?.state;
}

/** Turns off and uninstalls, through the api, each plugin this file touched that is still installed. */
async function tidyUp(api: APIRequestContext): Promise<void> {
  for (const { name } of touched) {
    if ((await stateOf(api, name)) === 'enabled')
      expect((await api.post(`/api/v1/plugins/${name}/disable`)).status()).toBe(200);
  }
  for (const { name } of touched) {
    if ((await stateOf(api, name)) === 'installed')
      expect((await api.delete(`/api/v1/plugins/${name}`)).status()).toBe(204);
  }
}

test.afterEach(async ({ page }) => {
  await tidyUp(page.request);
});

/** Opens `plugin`'s details from its ⋯ menu and answers the panel. */
async function openDetails(page: Page, plugin: ShownPlugin): Promise<Locator> {
  await (await openPluginMenu(page, plugin)).getByRole('menuitem', { name: 'Details' }).click();
  const panel = page.getByRole('dialog', { name: `Details for ${plugin.displayName}` });
  await expect(panel).toBeVisible();
  return panel;
}

async function closeDetails(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Close details' }).click();
  await expect(page.getByRole('dialog', { name: /^Details for / })).toHaveCount(0);
}

/** Picks Turn on… in `plugin`'s menu, answering the pop-up refusing it, the api's sentence `detail` in it. */
async function turnOnRefused(page: Page, plugin: ShownPlugin, detail: string): Promise<Locator> {
  await (await openPluginMenu(page, plugin)).getByRole('menuitem', { name: 'Turn on…' }).click();
  const refused = page.getByRole('dialog', { name: 'Not turned on' });
  await expect(refused).toContainText(detail, { timeout: stepTimeout });
  return refused;
}

/** Closes the refusal pop-up `refused` with Done. */
async function done(refused: Locator): Promise<void> {
  await refused.getByRole('button', { name: 'Done' }).click();
  await expect(refused).toHaveCount(0);
}

/** The "Ready to run?" checklist in `panel`. */
const readyToRun = (panel: Locator) => panel.getByRole('region', { name: 'Ready to run?' });

test('Sara is told File PDFs into a folder needs a newer Auto-tag, and walks Needs Hello through Hello being installed, turned on, off, kept and back on', async ({
  page,
}) => {
  test.setTimeout(20 * stepTimeout);
  await openPlugins(page);

  // File PDFs into a folder: installed, turning it on is refused in the api's words.
  await takePluginStep(page, pdfFolder, {
    step: 'Install…',
    title: `Install ${pdfFolder.displayName}?`,
    action: 'Install',
  });
  await expect(pluginRow(page, pdfFolder.name)).toContainText('Installed');
  const tooOld = await turnOnRefused(
    page,
    pdfFolder,
    `${pdfFolder.displayName} can’t be turned on until it has ${autoTag.displayName} >=1.0.0 (${olderAutoTagVersion} is here).`,
  );
  // Auto-tag's name there is a link that opens its details.
  const autoTagLink = tooOld.getByRole('link', { name: autoTag.displayName, exact: true });
  await expect(autoTagLink).toHaveAttribute('href', `#plugin-${autoTag.name}`);
  await autoTagLink.click();
  await expect(tooOld).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: `Details for ${autoTag.displayName}` }),
  ).toBeVisible();
  await closeDetails(page);
  await expect(pluginRow(page, pdfFolder.name)).toContainText('Installed');

  // Needs Hello: installed, its checklist says Hello isn't, and installs it in one click.
  await takePluginStep(page, needsHello, {
    step: 'Install…',
    title: `Install ${needsHello.displayName}?`,
    action: 'Install',
  });
  const needsHelloRow = pluginRow(page, needsHello.name);
  await expect(needsHelloRow).toContainText('Installed');
  let panel = await openDetails(page, needsHello);
  let checklist = readyToRun(panel);
  await expect(checklist).toContainText('0 of 1 ready');
  await expect(checklist).toContainText('Not installed yet.');
  await checklist.getByRole('button', { name: `Install ${hello.displayName}` }).click();
  const install = page.getByRole('dialog', { name: `Install ${hello.displayName}?` });
  await install.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(install).toHaveCount(0, { timeout: stepTimeout });
  await expect(checklist).toContainText('Installed but off.');
  await expect(checklist).toContainText('0 of 1 ready');
  await closeDetails(page);
  await expect(pluginRow(page, hello.name)).toContainText('Installed');

  // Turning Needs Hello on is refused while Hello is off.
  await done(
    await turnOnRefused(
      page,
      needsHello,
      `${needsHello.displayName} can’t be turned on until it has ${hello.displayName} >=1.0.0 (it is off).`,
    ),
  );
  await expect(needsHelloRow).toContainText('Installed');

  // The checklist turns Hello on through its approval pop-up; then Needs Hello turns on.
  panel = await openDetails(page, needsHello);
  checklist = readyToRun(panel);
  await checklist.getByRole('button', { name: `Turn on ${hello.displayName}` }).click();
  const approval = page.getByRole('dialog', { name: `Turn on ${hello.displayName}?` });
  await approval.getByRole('button', { name: 'Approve and turn on' }).click();
  await expect(approval).toHaveCount(0, { timeout: stepTimeout });
  await expect(checklist).toContainText('1 of 1 ready');
  await closeDetails(page);
  await expect(pluginRow(page, hello.name)).toContainText('Enabled');
  await takePluginStep(page, needsHello, {
    step: 'Turn on…',
    title: `Turn on ${needsHello.displayName}?`,
    action: 'Approve and turn on',
  });
  await expect(needsHelloRow).toContainText('Enabled');

  // Turning Hello off warns by name; confirmed, Needs Hello is held off, needing Hello.
  await (await openPluginMenu(page, hello)).getByRole('menuitem', { name: 'Turn off…' }).click();
  const turnOff = page.getByRole('dialog', { name: `Turn off ${hello.displayName}?` });
  await turnOff.getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect(turnOff).toContainText(
    `Turning ${hello.displayName} off also holds off ${needsHello.displayName}, which needs it.`,
    { timeout: stepTimeout },
  );
  await turnOff.getByRole('button', { name: 'Turn off and hold them off' }).click();
  await expect(turnOff).toHaveCount(0, { timeout: stepTimeout });
  await expect(pluginRow(page, hello.name)).toContainText('Installed');
  // The state pill, not the grey "Needs Hello >=1.0.0" hint under the name, which always shows.
  const heldOff = needsHelloRow
    .getByRole('cell')
    .filter({ hasNot: page.getByRole('note') })
    .getByText(`Needs ${hello.displayName} >=1.0.0`, { exact: true });
  await expect(heldOff).toBeVisible();
  panel = await openDetails(page, needsHello);
  checklist = readyToRun(panel);
  await expect(checklist).toContainText('0 of 1 ready');
  await expect(checklist).toContainText('It is on but held off');
  await closeDetails(page);

  // Uninstalling Hello is refused while Needs Hello is installed.
  await (await openPluginMenu(page, hello)).getByRole('menuitem', { name: 'Uninstall…' }).click();
  const uninstall = page.getByRole('dialog', { name: `Uninstall ${hello.displayName}?` });
  await uninstall.getByRole('button', { name: 'Uninstall', exact: true }).click();
  const kept = page.getByRole('dialog', { name: 'Not uninstalled' });
  await expect(kept).toContainText(
    `${hello.displayName} can’t be uninstalled while ${needsHello.displayName}, which needs it, is installed. Uninstall it first.`,
    { timeout: stepTimeout },
  );
  await done(kept);
  await expect(pluginRow(page, hello.name)).toContainText('Installed');

  // Hello back on brings Needs Hello back.
  await takePluginStep(page, hello, {
    step: 'Turn on…',
    title: `Turn on ${hello.displayName}?`,
    action: 'Approve and turn on',
  });
  await expect(pluginRow(page, hello.name)).toContainText('Enabled');
  await expect(heldOff).toHaveCount(0);
  await expect(needsHelloRow).toContainText('Enabled');

  // Everything as it was found.
  await tidyUp(page.request);
  for (const { name } of touched) expect(await stateOf(page.request, name)).toBe('available');
});
