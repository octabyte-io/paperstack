// Settings → Plugins as the plugin demos walk it: a plugin's row, its ⋯ menu and the steps it offers,
// and the documents list where they see what a plugin did.
import { type APIRequestContext, expect, type Locator, type Page } from '@playwright/test';
import { answer, type Named } from './api';
import { clickUntil } from './click-until';
import { sidebarLink } from './stack';

/**
 * How long a tag or a thumbnail may take: the worker hands the upload's event to the plugin's own
 * process (started on its first event) and the thumbnail maker, and the first PDF starts Poppler.
 */
export const workerTimeout = 90_000;

/** How long a plugin step (install, turn on or off, uninstall) may take once clicked. */
export const stepTimeout = 30_000;

/** Goes to Settings → Plugins through the sidebar. */
export async function openPlugins(page: Page): Promise<void> {
  await sidebarLink(page, 'Settings').click();
  await page
    .getByRole('list', { name: 'Settings sections' })
    .getByRole('link', { name: 'Plugins', exact: true })
    .click();
  await expect(page).toHaveURL('/settings/plugins');
}

/** The documents list's row titled `title`. */
export const rowOf = (page: Page, title: string) =>
  page.locator('[data-document]').filter({ has: page.getByTitle(title, { exact: true }) });

/**
 * Where a click on a document's row opens its details panel: its Type cell (shown from `md` up),
 * away from its title, a link to its document page that a long title stretches under the middle of
 * the first cell, its tile's select box and its icon buttons.
 */
export const besideTitle = (row: Locator) => row.getByRole('cell').nth(1);

/**
 * Opens Documents afresh and the details panel of the document titled `title`; answers it. Loaded
 * afresh: the sidebar's Documents link on `/` keeps the list as it was, without the documents
 * uploaded through the api since.
 */
export async function openDetails(page: Page, title: string): Promise<Locator> {
  await page.goto('/');
  const panel = page.getByRole('dialog', { name: `Details for ${title}` });
  await clickUntil(besideTitle(rowOf(page, title)), panel);
  return panel;
}

/**
 * Opens Documents afresh and the document page of the document titled `title`, through the title's
 * link on its row; answers the page's main part (its header, file and tabs).
 */
export async function openDocumentPage(page: Page, title: string): Promise<Locator> {
  await page.goto('/');
  await rowOf(page, title).getByRole('link', { name: title, exact: true }).click();
  await expect(page).toHaveURL(/\/documents\/[^/?]+$/);
  const main = page.getByRole('main');
  await expect(main.getByRole('tablist', { name: 'Show' })).toBeVisible();
  return main;
}

/** The tag chips the row shows (each chip carries its name as its hover text). */
export const chipsOf = (row: Locator) => row.locator('span[title]:visible');

/** Reloads the list until `row` shows exactly the tags `tags` (the list doesn't refetch tags by itself). */
export async function expectTags(page: Page, row: Locator, tags: string[]): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(chipsOf(row)).toHaveText(tags, { timeout: 3000 });
  }).toPass({ timeout: workerTimeout });
}

/** The row of the plugin with the fixed name `name`. */
export const pluginRow = (page: Page, name: string) => page.locator(`[data-plugin="${name}"]`);

const menu = (page: Page) => page.getByRole('menu');

/** The plugin with its fixed name and the name the page shows. */
export interface ShownPlugin {
  name: string;
  displayName: string;
}

/** Opens `plugin`'s ⋯ menu and answers it. */
export async function openPluginMenu(page: Page, plugin: ShownPlugin): Promise<Locator> {
  await clickUntil(
    pluginRow(page, plugin.name).getByRole('button', { name: `More for ${plugin.displayName}` }),
    menu(page),
  );
  return menu(page);
}

/** A tab of a plugin's page, as its address names it: Settings, Commands & jobs, or Scopes & events. */
const pluginPageTabs = {
  Overview: undefined,
  Settings: 'settings',
  'Commands & jobs': 'jobs',
  'Scopes & events': 'scopes',
} as const;

/** Opens `plugin`'s page under Settings → Plugins on its tab `tab`; answers that tab's body. */
export async function openPluginPage(
  page: Page,
  plugin: ShownPlugin,
  tab: keyof typeof pluginPageTabs = 'Overview',
): Promise<Locator> {
  const query = pluginPageTabs[tab];
  await page.goto(`/settings/plugins/${plugin.name}${query === undefined ? '' : `?tab=${query}`}`);
  const body = page.getByRole('main').getByRole('tabpanel', { name: tab });
  await expect(body).toBeVisible();
  return body;
}

/** Opens `plugin`'s page on its Settings tab; answers its settings form. */
export async function openPluginSettings(page: Page, plugin: ShownPlugin): Promise<Locator> {
  const form = (await openPluginPage(page, plugin, 'Settings')).getByRole('form', {
    name: `${plugin.displayName} settings`,
  });
  await expect(form).toBeVisible();
  return form;
}

/** Picks `step` in `plugin`'s ⋯ menu, then `action` in the pop-up titled `title`, which then closes. */
export async function takePluginStep(
  page: Page,
  plugin: ShownPlugin,
  { step, title, action }: { step: string; title: string; action: string },
): Promise<void> {
  await (await openPluginMenu(page, plugin)).getByRole('menuitem', { name: step }).click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: action, exact: true }).click();
  // A step runs the plugin's own hook in the worker, and installing one that keeps data first sets
  // up its tables, which takes a while on a busy machine.
  await expect(dialog).toHaveCount(0, { timeout: stepTimeout });
}

/** Installs `plugin` and turns it on through the approval pop-up, its row then saying Enabled. */
export async function installAndTurnOn(page: Page, plugin: ShownPlugin): Promise<void> {
  await takePluginStep(page, plugin, {
    step: 'Install…',
    title: `Install ${plugin.displayName}?`,
    action: 'Install',
  });
  await takePluginStep(page, plugin, {
    step: 'Turn on…',
    title: `Turn on ${plugin.displayName}?`,
    action: 'Approve and turn on',
  });
  await expect(pluginRow(page, plugin.name)).toContainText('Enabled');
}

/**
 * Deletes for good the documents titled one of `titles` and the tags named one of `tags`, through
 * the api, so the later files (which start from an organization with no documents) find none.
 */
export async function deleteLeftovers(
  api: APIRequestContext,
  { titles, tags }: { titles: readonly string[]; tags: readonly string[] },
): Promise<void> {
  const { items: documents } = await answer<{ items: (Named & { title: string })[] }>(
    await api.get('/api/v1/documents'),
  );
  for (const { id } of documents.filter(({ title }) => titles.includes(title))) {
    expect((await api.delete(`/api/v1/documents/${id}`)).status()).toBe(204);
    expect((await api.delete(`/api/v1/trash/${id}`)).status()).toBe(204);
  }
  for (const name of tags) {
    const { items: found } = await answer<{ items: Named[] }>(
      await api.get(`/api/v1/tags?name=${encodeURIComponent(name)}`),
    );
    for (const { id } of found) expect((await api.delete(`/api/v1/tags/${id}`)).status()).toBe(204);
  }
}
