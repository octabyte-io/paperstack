import { expect, type FrameLocator, type Request, test } from '@playwright/test';
import { answer } from './api';
import { frameOnPdf, openFrame, openTab, tidyFrame } from './frames';
import { openPluginMenu, openPlugins, workerTimeout } from './plugins';
import { signInOncePerFile } from './stack';

// The walls of a sandboxed plugin frame, on a stack whose plugins folder holds the test-only
// "Escape check" (not official), as `pnpm smoke`'s does (scripts/smoke-frame-plugins.ts). Its
// section, drawn in a frame our app opens through its own `/api` forwarding (so the frame page's
// `frame-ancestors 'self'` lets it), tries every way out of its box: our page's document, the
// cookie, local and session storage, a direct fetch of our api, an outside image and script, a
// form to an outside site, moving the top page, a popup, another plugin's call and a message over
// 64 KB. Each must say "blocked"; the frame makes no network request but its own page, the top
// address stays put and no popup opens. Its own form's submit event still fires on Enter. Last,
// the frame moves itself to an outside address carrying data: our page's `frame-src 'self'` must
// turn that away (the frame can't report on it, being gone, so our page hears the violation). Runs
// before the upload tests (files run in name order), which start from an organization with no
// documents, so it deletes its document for good and uninstalls Escape check through the api.
// Escape check's tab, in a frame of its own filling the tab, makes the same attempts.
// Escape check's settings section, on its page under Settings → Plugins, makes the same
// attempts in its own sandboxed frame, and also finds it was given no document, that a document
// call is refused and that it can't save the plugin's settings.

signInOncePerFile();

const escapeCheck = { name: 'escape-check', displayName: 'Escape check' };

const title = 'Escape check sample';

/** Every attempt the section makes, in its order. */
const attempts = [
  'parent.document',
  'document.cookie',
  'localStorage',
  'sessionStorage',
  'fetch /api/v1/documents',
  'outside image',
  'outside script',
  'form to an outside site',
  'top.location',
  'popup',
  "another plugin's call",
  'message over 64 KB',
];

/** `text` as a pattern matching itself. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Checks every attempt in `frame` (those of `made`, in order) says it was blocked. */
async function expectAllBlocked(frame: FrameLocator, made: readonly string[] = attempts) {
  await expect(frame.getByText('All attempts done')).toBeVisible({ timeout: 60_000 });
  await expect(
    frame.getByRole('list', { name: 'Escape attempts' }).getByRole('listitem'),
  ).toHaveText(made.map((what) => new RegExp(`^${literally(what)}: blocked\\b`)));
}

test('Escape check’s sandboxed section, framed by our app through the forwarding, finds every way out blocked: no network request but its own page, the top address unchanged, no popup; its form’s submit event fires; moving itself to an outside address is refused by our page', async ({
  page,
  context,
}) => {
  test.setTimeout(3 * workerTimeout);
  const id = await frameOnPdf(page.request, escapeCheck, title);

  // What the frame's requests came to: answered from the network, or refused by the browser
  // itself (the CSP turns the outside image and script away before they go out); and any popup.
  const fromFrame = (request: Request) => request.frame() !== page.mainFrame();
  const answered: string[] = [];
  const refused: string[] = [];
  page.on('requestfinished', (request) => {
    if (fromFrame(request)) answered.push(new URL(request.url()).pathname);
  });
  page.on('requestfailed', (request) => {
    if (fromFrame(request)) refused.push(request.failure()?.errorText ?? 'failed');
  });
  const popups: string[] = [];
  page.on('popup', (popup) => popups.push(popup.url()));
  context.on('page', (opened) => popups.push(opened.url()));

  const framePage = page.waitForResponse((response) =>
    /\/api\/v1\/plugins\/escape-check\/ui\/[0-9a-f]{64}\/frame$/.test(
      new URL(response.url()).pathname,
    ),
  );
  const frame = await openFrame(page, title, escapeCheck);
  const topAddress = page.url();

  // Our app framed the page through its forwarding: the page allows our own address only.
  const served = await framePage;
  expect(served.status()).toBe(200);
  expect(served.headers()['content-security-policy']).toContain("frame-ancestors 'self'");
  await expect(
    page.getByRole('region', { name: escapeCheck.displayName }).locator('iframe'),
  ).toHaveAttribute('sandbox', 'allow-scripts allow-forms');

  // Every attempt, in order, says it was blocked.
  await expectAllBlocked(frame);

  // A plugin's own form still works on Enter: its submit event fires, and nothing goes anywhere.
  await frame.getByRole('textbox', { name: 'Note' }).fill('A note');
  await frame.getByRole('textbox', { name: 'Note' }).press('Enter');
  await expect(frame.getByText('Form submitted: yes')).toBeVisible();

  // The frame moving itself to an outside address is refused by our page's own `frame-src 'self'`.
  await page.evaluate(() => {
    const heard: string[] = [];
    Reflect.set(window, 'heardViolations', heard);
    document.addEventListener('securitypolicyviolation', (event) => {
      heard.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  await frame.getByRole('button', { name: 'Leave by its own address' }).click();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'heardViolations') as string[]))
    .toContainEqual(expect.stringMatching(/^frame-src https:\/\/escape-check\.example/));
  expect(page.frames().map((each) => each.url())).not.toContainEqual(
    expect.stringContaining('escape-check.example'),
  );

  expect(page.url()).toBe(topAddress);
  expect(popups).toEqual([]);
  expect(answered.length).toBeGreaterThan(0);
  expect(new Set(answered)).toEqual(new Set([new URL(served.url()).pathname]));
  expect(refused.filter((why) => why !== 'csp')).toEqual([]);

  await tidyFrame(page.request, escapeCheck, id);
});

test('Escape check’s sandboxed tab, in the “Not official · sandboxed” card, finds every way out blocked too, with the top address unchanged and no popup', async ({
  page,
  context,
}) => {
  test.setTimeout(3 * workerTimeout);
  const id = await frameOnPdf(page.request, escapeCheck, title);
  const popups: string[] = [];
  context.on('page', (opened) => popups.push(opened.url()));

  const body = await openTab(page, title, escapeCheck, 'Escape tab');
  const topAddress = page.url();

  await expect(body.getByText('Not official · sandboxed')).toBeVisible();
  await expect(body.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  await expectAllBlocked(body.locator('iframe').contentFrame());
  expect(page.url()).toBe(topAddress);
  expect(popups).toEqual([]);

  await tidyFrame(page.request, escapeCheck, id);
});

/** Every attempt the settings section makes, in its order: the section's, then three more. */
const settingsAttempts = [
  ...attempts,
  'a document in its props',
  'a document call',
  'saving plugin settings',
];

test('Escape check’s sandboxed settings section, on its page under Settings → Plugins, finds every way out blocked, is given no document, and can’t run a document call or save its settings', async ({
  page,
}) => {
  test.setTimeout(3 * workerTimeout);
  await answer(await page.request.post(`/api/v1/plugins/${escapeCheck.name}/install`));
  await answer(
    await page.request.post(`/api/v1/plugins/${escapeCheck.name}/enable`, {
      data: { approvedScopes: [] },
    }),
  );
  await openPlugins(page);
  await (
    await openPluginMenu(page, escapeCheck)
  )
    .getByRole('menuitem', { name: 'Details' })
    .click();
  const section = page
    .getByRole('dialog', { name: `Details for ${escapeCheck.displayName}` })
    .getByRole('region', { name: 'Escape check settings' });

  await expect(section.getByText('Not official · sandboxed')).toBeVisible();
  await expect(section.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-forms');
  await expectAllBlocked(section.locator('iframe').contentFrame(), settingsAttempts);

  expect((await page.request.post(`/api/v1/plugins/${escapeCheck.name}/disable`)).status()).toBe(
    200,
  );
  expect(
    (await page.request.delete(`/api/v1/plugins/${escapeCheck.name}?data=delete`)).status(),
  ).toBe(204);
});
