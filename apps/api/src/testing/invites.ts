// Test helpers for the invite tests: an invite with a live link, and the dead-link answer.

/** The problem body every dead invite link answers, whatever made it dead. */
export const inviteLinkDead = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'invite_link_dead',
  detail: 'This invite link no longer works. Ask the person who invited you for a new one.',
};

/**
 * Invites `email` as the owner signed in with `cookie` on the api at `url`, then makes a live link
 * with Copy invite link. Answers the invite's id and the link's token.
 */
export async function inviteSomeone(
  url: string,
  cookie: string,
  email: string,
): Promise<{ id: string; token: string }> {
  const created = await fetch(`${url}/api/v1/invites`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ email }),
  });
  const { id } = (await created.json()) as { id: string };
  return { id, token: await copyInviteLink(url, cookie, id) };
}

/** Makes a new live link for invite `id` with Copy invite link, and answers its token. */
export async function copyInviteLink(url: string, cookie: string, id: string): Promise<string> {
  const response = await fetch(`${url}/api/v1/invites/${id}/link`, {
    method: 'POST',
    headers: { cookie },
  });
  const { link } = (await response.json()) as { link: string };
  return link.split('#')[1] ?? '';
}
