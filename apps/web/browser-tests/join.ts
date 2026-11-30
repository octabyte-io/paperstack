import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  expect,
  type Page,
} from '@playwright/test';
import { answer } from './api';
import { owner } from './stack';

/**
 * Opens an invite `link` in a fresh browser, as the invited person's own, joins as `teammate` and
 * checks they land on Documents with the welcome card. Hands back their page and browser.
 */
export async function joinWithLink(
  browser: Browser,
  link: string,
  teammate: { email: string; name: string },
): Promise<{ them: Page; theirs: BrowserContext }> {
  const theirs = await browser.newContext();
  const them = await theirs.newPage();
  await them.goto(link);
  await expect(
    them.getByText(`${owner.name} invited you to join ${owner.organizationName}.`),
  ).toBeVisible();
  await expect(them.getByRole('textbox', { name: 'Email' })).toHaveValue(teammate.email);
  await them.getByRole('textbox', { name: 'Your name' }).fill(teammate.name);
  await them.getByLabel('Password', { exact: true }).fill('paper boats float well');
  await them.getByRole('button', { name: `Join ${owner.organizationName}` }).click();

  await expect(them).toHaveURL('/?welcome=1');
  await expect(
    them.getByText(`These are your team's documents. Next time, sign in with ${teammate.email}.`),
  ).toBeVisible();
  return { them, theirs };
}

/**
 * On the Team page, invites `email` on a stack with no email set up, where the panel says so and
 * makes a link straight away; copies it and answers it.
 */
export async function copiedInviteLink(page: Page, email: string): Promise<string> {
  await page.goto('/team');
  await page.getByText('+ Invite someone by email').click();
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(page.getByText("Email isn't set up on this server")).toBeVisible();
  const linkBox = page.getByRole('textbox', { name: 'Invite link' });
  await expect(linkBox).toHaveValue(/\/invite#[\w-]{43}$/);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  return linkBox.inputValue();
}

/**
 * A teammate called `name` with an address and a name of their own for this `run` (such as
 * `String(Date.now())`), so a flow can invite them again on the same stack.
 */
export function stampedTeammate(name: string, run: string): { email: string; name: string } {
  return { email: `${name.toLowerCase()}-${run}@example.com`, name: `${name} ${run.slice(-4)}` };
}

/**
 * Invites each of `teammates` with a copied link (invites start on Member) and has them join,
 * each in a fresh browser of their own. Answers their pages and browsers in the same order.
 */
export async function joinedMembers(
  page: Page,
  browser: Browser,
  teammates: readonly { email: string; name: string }[],
): Promise<{ them: Page; theirs: BrowserContext }[]> {
  const joined: { them: Page; theirs: BrowserContext }[] = [];
  for (const teammate of teammates) {
    const link = await copiedInviteLink(page, teammate.email);
    joined.push(await joinWithLink(browser, link, teammate));
  }
  return joined;
}

/** A Member who joined through an invite link, in a browser of their own. */
export interface JoinedMember {
  userId: string;
  membershipId: string;
  page: Page;
  context: BrowserContext;
}

/**
 * Invites a Member called `name` through the api and has them join with the link in a fresh
 * browser of their own (given `permissions`, such as the clipboard's), opened on Documents.
 */
export async function joinedMember(
  api: APIRequestContext,
  browser: Browser,
  baseURL: string,
  { name, permissions = [] }: { name: string; permissions?: string[] },
): Promise<JoinedMember> {
  const email = `${name.toLowerCase().replaceAll(' ', '-')}-${String(Date.now())}@example.com`;
  const invite = await answer<{ id: string }>(
    await api.post('/api/v1/invites', { data: { email, role: 'member' } }),
  );
  const { link } = await answer<{ link: string }>(
    await api.post(`/api/v1/invites/${invite.id}/link`),
  );
  const context = await browser.newContext({ baseURL, permissions });
  await answer(
    await context.request.post('/api/v1/invites/accept', {
      data: { token: new URL(link).hash.slice(1), name, password: 'paper boats float well' },
    }),
  );
  const { items } = await answer<{ items: { id: string; userId: string; email: string }[] }>(
    await api.get('/api/v1/memberships'),
  );
  const membership = items.find((each) => each.email === email);
  if (!membership) throw new Error(`${name} should have joined`);
  const page = await context.newPage();
  await page.goto('/');
  return { userId: membership.userId, membershipId: membership.id, page, context };
}
