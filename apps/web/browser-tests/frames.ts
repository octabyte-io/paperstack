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
import { openDocumentPage } from './plugins';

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
 * a fresh load), then the document page of the document titled `title`; answers `plugin`'s frame
 * in its section on the Details tab.
 */
export async function openFrame(
  page: Page,
  title: string,
  plugin: FramePlugin,
): Promise<FrameLocator> {
  const section = (await openDocumentPage(page, title)).getByRole('region', {
    name: plugin.displayName,
  });
  await expect(section).toBeVisible();
  return section.locator('iframe').contentFrame();
}

/**
 * Opens `plugin`'s tab `tab` on the document page of the document titled `title` (from under
 * "More ▾", where the plugins' tabs sit), its frame drawn; answers the tab's body.
 */
export async function openTab(
  page: Page,
  title: string,
  plugin: FramePlugin,
  tab: string,
): Promise<Locator> {
  await openFrame(page, title, plugin);
  return pickTab(page, page.getByRole('main'), tab);
}

/**
 * Picks the tab `tab` on the open document page (`main`, its main part), from under "More ▾" when
 * it isn't on the strip; answers the tab's body. Clicked until it shows: a click before the page
 * has hydrated does nothing yet.
 */
export async function pickTab(page: Page, main: Locator, tab: string): Promise<Locator> {
  const strip = main.getByRole('tablist', { name: 'Show' });
  const shown = strip.getByRole('tab', { name: tab });
  const body = main.getByRole('tabpanel', { name: tab });
  if (await shown.isVisible()) await clickUntil(shown, body);
  else {
    const item = page.getByRole('menuitemradio', { name: tab });
    await clickUntil(strip.getByRole('tab', { name: 'More' }), item);
    await item.click();
  }
  await expect(body).toBeVisible();
  return body;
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
