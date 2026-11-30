// The test-only sandboxed plugins of the frame specs (written into the smoke plugins folder by
// scripts/smoke-frame-plugins.ts): turned on and tidied away through the api, their section
// opened on an uploaded PDF.
import { realPdf } from '@paperstack/config/test-files';
import {
  type APIRequestContext,
  expect,
  type FrameLocator,
  type Locator,
  type Page,
} from '@playwright/test';
import { answer } from './api';
import { clickUntil } from './click-until';
import { rowOf } from './plugins';

/** A test-only plugin with one sandboxed section, its title being the plugin's display name. */
export interface FramePlugin {
  name: string;
  displayName: string;
}

/**
 * Installs and turns on `plugin` (it asks no scopes) and uploads a small PDF titled `title` to
 * show its section on, through the api; answers the document's id.
 */
export async function frameOnPdf(
  api: APIRequestContext,
  plugin: FramePlugin,
  title: string,
): Promise<string> {
  await answer(await api.post(`/api/v1/plugins/${plugin.name}/install`));
  await answer(
    await api.post(`/api/v1/plugins/${plugin.name}/enable`, { data: { approvedScopes: [] } }),
  );
  const file = { name: `${title}.pdf`, mimeType: 'application/pdf', buffer: realPdf(2048) };
  return (
    await answer<{ id: string }>(await api.post('/api/v1/documents', { multipart: { file } }))
  ).id;
}

/**
 * Opens Documents afresh (a document uploaded through the api since the page loaded shows only on
 * a fresh load), then the details panel of the document titled `title`; answers `plugin`'s frame
 * there.
 */
export async function openFrame(
  page: Page,
  title: string,
  plugin: FramePlugin,
): Promise<FrameLocator> {
  await page.goto('/');
  const section = page
    .getByRole('dialog', { name: `Details for ${title}` })
    .getByRole('region', { name: plugin.displayName });
  await clickUntil(rowOf(page, title).getByRole('cell').first(), section);
  return section.locator('iframe').contentFrame();
}

/**
 * Opens `plugin`'s tab `tab` in the details panel of the document titled `title` (from under
 * "More ▾" when it doesn't fit the strip), its frame drawn; answers the tab's body.
 */
export async function openTab(
  page: Page,
  title: string,
  plugin: FramePlugin,
  tab: string,
): Promise<Locator> {
  await openFrame(page, title, plugin);
  return pickTab(page, page.getByRole('dialog', { name: `Details for ${title}` }), tab);
}

/**
 * Picks the tab `tab` in the open details `panel`, from under "More ▾" when it doesn't fit the
 * strip; answers the tab's body.
 */
export async function pickTab(page: Page, panel: Locator, tab: string): Promise<Locator> {
  const strip = panel.getByRole('tablist', { name: 'Show' });
  const shown = strip.getByRole('tab', { name: tab });
  if (await shown.isVisible()) await shown.click();
  else {
    await strip.getByRole('tab', { name: 'More' }).click();
    await page.getByRole('menuitemradio', { name: tab }).click();
  }
  return panel.getByRole('tabpanel', { name: tab });
}

/**
 * Deletes document `id` for good and uninstalls `plugin`, deleting its data, so the later files
 * (which start from an organization with no documents) find neither.
 */
export async function tidyFrame(
  api: APIRequestContext,
  plugin: FramePlugin,
  id: string,
): Promise<void> {
  expect((await api.delete(`/api/v1/documents/${id}`)).status()).toBe(204);
  expect((await api.delete(`/api/v1/trash/${id}`)).status()).toBe(204);
  expect((await api.post(`/api/v1/plugins/${plugin.name}/disable`)).status()).toBe(200);
  expect((await api.delete(`/api/v1/plugins/${plugin.name}?data=delete`)).status()).toBe(204);
}
