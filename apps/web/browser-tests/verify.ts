// What the verify browser flows share: an owner who isn't verified yet, and the verify notice.
import { expect, type Page, test } from '@playwright/test';
import { signIn } from './stack';

const alreadyVerified =
  "The owner's email is already verified on this stack, so the verify flow can't run. " +
  'Point the browser tests at a stack whose owner is not verified yet (pnpm smoke makes one).';

/** Signs the owner in; stops the test with a clear reason when their email is already verified. */
export async function signInUnverifiedOwner(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page).toHaveURL('/');
  const me = (await (await page.request.get('/api/v1/me')).json()) as {
    user: { emailVerified: boolean };
  };
  test.skip(me.user.emailVerified, alreadyVerified);
}

/** The verify strip under the top bar, by its bold title. */
export const strip = (page: Page, title: string) =>
  page.getByRole('status').filter({ hasText: `${title}.` });

/** The avatar's menu button; its name says when the email still needs verifying. */
export const avatar = (page: Page) => page.getByRole('button', { name: /^User menu for / });
