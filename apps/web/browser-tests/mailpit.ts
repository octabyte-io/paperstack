// The Mailpit the stack's email goes to, for the email-tagged browser tests (`@email`): `pnpm smoke`
// runs them in its email pass with BROWSER_TESTS_MAILPIT_URL set to that Mailpit's address. Everywhere
// else they are skipped, so no other browser test ever needs a mail catcher.
import { expect } from '@playwright/test';

export const mailpitUrl = process.env['BROWSER_TESTS_MAILPIT_URL'];

/** Why an email-tagged test is skipped without a Mailpit. */
export const noMailpit = 'Set BROWSER_TESTS_MAILPIT_URL to run the email flows.';

export interface CaughtEmail {
  ID: string;
  Subject: string;
  To: { Address: string }[];
  /** The plain-text part. */
  Text: string;
}

/** The latest email Mailpit caught for `address`, or `undefined` when none came yet. */
export async function latestEmailTo(address: string): Promise<CaughtEmail | undefined> {
  const api = `${mailpitUrl ?? ''}/api/v1`;
  const query = new URLSearchParams({ query: `to:"${address}"`, limit: '1' });
  const found = (await (await fetch(`${api}/search?${query.toString()}`)).json()) as {
    messages: { ID: string }[];
  };
  const id = found.messages[0]?.ID;
  if (id === undefined) return undefined;
  return (await (await fetch(`${api}/message/${id}`)).json()) as CaughtEmail;
}

/**
 * Waits for a new email to `address` (any but the one with ID `after`) with `subject`, and answers
 * the link in its plain text that goes to `path` with a token after `#` (such as `/verify-email`).
 */
export async function linkInNewEmail(
  address: string,
  { after, subject, path }: { after: string | undefined; subject: string; path: string },
): Promise<string> {
  const linkTo = new RegExp(`^.*?(http\\S+${path}#[\\w-]+)$`, 'm');
  let link = '';
  await expect
    .poll(async () => {
      const email = await latestEmailTo(address);
      if (email === undefined || email.ID === after || email.Subject !== subject) return '';
      link = linkTo.exec(email.Text)?.[1] ?? '';
      return link;
    })
    .not.toBe('');
  return link;
}
