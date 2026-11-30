import { expect, test } from '@playwright/test';
import { makeAccessToken } from './access-tokens';
import { owner, signInOncePerFile } from './stack';

// The API docs page's "try it", through the whole stack: from the user menu to a call made with a
// real token. Only the path to one call is tested here, not the rest of Scalar's screens.

signInOncePerFile();

test('the owner opens the API docs from the user menu and lists the documents with a token', async ({
  page,
  context,
}, testInfo) => {
  // Nothing the app or the docs load may come from outside the install: any such request is
  // stopped and fails the test.
  const install = new URL(String(testInfo.project.use.baseURL)).origin;
  const outside: string[] = [];
  await context.route('**/*', (route) => {
    const address = new URL(route.request().url());
    if (address.protocol.startsWith('http') && address.origin !== install) {
      outside.push(address.href);
      return route.abort('blockedbyclient');
    }
    return route.fallback();
  });

  const token = await makeAccessToken(page, {
    name: `API docs ${String(Date.now())}`,
    scopes: ['documents:read'],
    expiry: '7 days',
    password: owner.password,
  });

  // "API docs" in the user menu opens the docs in a new tab.
  const apiDocs = page.getByRole('link', { name: /^API docs/ });
  // A click before the page has hydrated doesn't open the menu yet, so try again until it does.
  await expect(async () => {
    await page.getByRole('button', { name: /^User menu for / }).click();
    await expect(apiDocs).toBeVisible({ timeout: 1000 });
  }).toPass();
  const [docs] = await Promise.all([context.waitForEvent('page'), apiDocs.click()]);
  await docs.waitForLoadState();
  expect(new URL(docs.url()).pathname).toBe('/api/docs');

  // Find "List documents" through the docs' search, and open its request window.
  await docs
    .getByRole('button', { name: /Open Search/ })
    .first()
    .click();
  await docs.keyboard.type('List documents');
  await docs.getByRole('option').filter({ hasText: 'List documents' }).first().click();
  await docs.getByRole('button', { name: /^Test Request.*get \/api\/v1\/documents\)$/ }).click();
  const client = docs.getByRole('dialog', { name: 'API Client' });
  const send = client.getByRole('button', { name: /^Send get request to / });
  const status = client.getByRole('link', { name: /^\d{3} / });

  // Without a token the call is refused; with the token in the bar it answers.
  await send.click();
  await expect(status).toHaveText('401 Unauthorized');
  await docs.getByRole('textbox', { name: 'Access token' }).fill(token);
  await expect(docs.locator('#token-status')).toHaveAttribute('data-state', 'ok');
  await send.click();
  await expect(status).toHaveText('200 OK');

  expect(outside).toEqual([]);
});
