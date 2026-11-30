import { expect, test } from '@playwright/test';

// The api's answer to the link lookup is made up here, so any stack will do and nothing changes on
// it. Looking a link up never spends it, so trouble is a banner on the join card with Try again.

const lookup = '**/api/v1/invites/lookup';
const link = `/invite#${'a'.repeat(43)}`;

test('too many tries shows as a banner on the join card, and Try again looks the link up again', async ({
  page,
}) => {
  await page.route(lookup, (route) =>
    route.fulfill({
      status: 429,
      headers: { 'content-type': 'application/problem+json', 'retry-after': '120' },
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Too Many Requests',
        status: 429,
        detail: 'Too many tries. Try again in a few minutes.',
        code: 'too_many_attempts',
      }),
    }),
  );
  await page.goto(link);

  await expect(page.getByRole('heading', { name: 'Join your team' })).toBeVisible();
  await expect(page.getByRole('alert').getByText('Too many tries')).toBeVisible();

  await page.unroute(lookup);
  await page.route(lookup, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        organizationName: 'Acme Docs',
        email: 'bo@example.com',
        inviterName: 'Ann Lee',
      }),
    }),
  );
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Ann Lee invited you to join Acme Docs.')).toBeVisible();
});

test('server trouble shows as a banner on the join card', async ({ page }) => {
  await page.route(lookup, (route) => route.fulfill({ status: 502, body: 'Bad gateway' }));
  await page.goto(link);

  await expect(page.getByRole('heading', { name: 'Join your team' })).toBeVisible();
  await expect(page.getByRole('alert').getByText("Joining didn't work")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});
