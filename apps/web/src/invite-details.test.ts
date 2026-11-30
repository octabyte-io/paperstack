import { describe, expect, it } from 'vitest';
import {
  cancelOutcome,
  copyLinkOutcome,
  invitePanel,
  madeInviteNote,
  resendOutcome,
} from './invite-details';
import type { Invite } from './team-list';

const invite = (status: Invite['status']): Invite => ({
  id: 'i1',
  email: 'bo@example.com',
  role: 'member',
  status,
  invitedBy: { id: 'u1', name: 'Jane Müller' },
  sentAt: '2026-10-01T09:00:00.000Z',
  expiresAt: '2026-10-08T09:00:00.000Z',
});

describe("an invite's details panel", () => {
  it('shows a pending invite with its Pending pill and no expired line', () => {
    expect(invitePanel(invite('pending'))).toEqual({
      pill: { label: 'Pending', tone: 'accent' },
      expiredOn: undefined,
    });
  });

  it('shows an expired invite with its Expired pill and when it expired', () => {
    expect(invitePanel(invite('expired'))).toEqual({
      pill: { label: 'Expired', tone: 'danger' },
      expiredOn: '2026-10-08T09:00:00.000Z',
    });
  });
});

describe('what Copy invite link shows', () => {
  const made = { link: 'https://docs.acme.com/invite#abc', expiresAt: '2026-10-20T09:00:00.000Z' };

  it('shows the new link, noting that the earlier one stopped working', () => {
    expect(copyLinkOutcome(200, made, true)).toEqual({
      kind: 'made',
      link: made.link,
      expiresAt: made.expiresAt,
      note: 'Copied. The earlier link for this invite no longer works.',
    });
  });

  it('asks to copy it by hand when the browser would not copy it', () => {
    expect(copyLinkOutcome(200, made, false)).toMatchObject({
      kind: 'made',
      note: 'Copy the link below. The earlier link for this invite no longer works.',
    });
  });

  it('says it is the only working link when it was made at once for a just-made invite', () => {
    expect(copyLinkOutcome(200, made, 'at-once')).toMatchObject({
      kind: 'made',
      note: "This is the invite's only working link.",
    });
  });

  it('says the invite no longer exists when the api has no such invite', () => {
    const body = { code: 'invite_not_found', detail: 'This invite does not exist any more.' };

    expect(copyLinkOutcome(404, body, false)).toEqual({
      kind: 'gone',
      tone: 'info',
      title: 'This invite no longer exists',
      text: 'Someone may have cancelled it or it was accepted. The list is now up to date.',
    });
  });

  it.each([
    ['no answer', 0, undefined],
    ['a refused role', 403, { code: 'not_allowed', detail: 'No.' }],
    ['server trouble', 500, { code: 'internal_error', detail: 'Oops.' }],
  ])('says the link could not be made for %s', (_, status, body) => {
    expect(copyLinkOutcome(status, body, false)).toEqual({
      kind: 'failed',
      tone: 'danger',
      title: 'No link was made',
      text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('what Resend shows', () => {
  const resent = { ...invite('pending'), sentAt: '2026-10-12T09:00:00.000Z' };
  const notSent =
    'Nothing was sent and the earlier link still works. To share a link another way, use Copy invite link.';

  it('says the invite was sent again', () => {
    expect(resendOutcome(200, resent)).toEqual({
      kind: 'sent',
      tone: 'success',
      title: 'Invite sent again',
      text: 'The email has a new link. The earlier link no longer works.',
    });
  });

  it('says email is not set up, pointing to Copy invite link', () => {
    const body = { code: 'email_not_set_up', detail: "Email isn't set up." };

    expect(resendOutcome(409, body)).toEqual({
      kind: 'refused',
      tone: 'info',
      title: "Email isn't set up on this server",
      text: notSent,
    });
  });

  it('says the email could not be sent, pointing to Copy invite link', () => {
    const body = { code: 'email_send_failed', detail: "Couldn't send." };

    expect(resendOutcome(502, body)).toEqual({
      kind: 'refused',
      tone: 'warning',
      title: 'The email could not be sent',
      text: notSent,
    });
  });

  it('says the invite no longer exists when the api has no such invite', () => {
    const body = { code: 'invite_not_found', detail: 'This invite does not exist any more.' };

    expect(resendOutcome(404, body)).toEqual({
      kind: 'gone',
      tone: 'info',
      title: 'This invite no longer exists',
      text: 'Someone may have cancelled it or it was accepted. The list is now up to date.',
    });
  });

  it.each([
    ['no answer', 0, undefined],
    ['a refused role', 403, { code: 'not_allowed', detail: 'No.' }],
    ['server trouble', 500, { code: 'internal_error', detail: 'Oops.' }],
  ])('says the invite was not resent for %s', (_, status, body) => {
    expect(resendOutcome(status, body)).toEqual({
      kind: 'failed',
      tone: 'danger',
      title: 'The invite was not resent',
      text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('what Cancel shows', () => {
  it('is done when the api cancelled it', () => {
    expect(cancelOutcome(204, undefined)).toEqual({ kind: 'cancelled' });
  });

  it('says the invite no longer exists when the api has no such invite', () => {
    const body = { code: 'invite_not_found', detail: 'This invite does not exist any more.' };

    expect(cancelOutcome(404, body)).toEqual({
      kind: 'gone',
      tone: 'info',
      title: 'This invite no longer exists',
      text: 'Someone may have cancelled it or it was accepted. The list is now up to date.',
    });
  });

  it.each([
    ['no answer', 0, undefined],
    ['a refused role', 403, { code: 'not_allowed', detail: 'No.' }],
    ['server trouble', 500, { code: 'internal_error', detail: 'Oops.' }],
  ])('says the invite was not cancelled for %s', (_, status, body) => {
    expect(cancelOutcome(status, body)).toEqual({
      kind: 'failed',
      tone: 'danger',
      title: 'The invite was not cancelled',
      text: "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('the note on a just-made invite', () => {
  it('says the invite was sent and fetches no link when the email went', () => {
    expect(madeInviteNote('bo@example.com', { sent: true })).toEqual({
      tone: 'success',
      title: 'Invite sent to bo@example.com',
      fetchLink: false,
    });
  });

  it('says email is not set up and fetches a link to share instead', () => {
    expect(madeInviteNote('bo@example.com', { sent: false, reason: 'not_set_up' })).toEqual({
      tone: 'info',
      title: "Email isn't set up on this server",
      text: 'The invite is saved. Copy the link below and send it to them any way you like.',
      fetchLink: true,
    });
  });

  it('says the email could not be sent and fetches a link to share instead', () => {
    expect(madeInviteNote('bo@example.com', { sent: false, reason: 'failed' })).toEqual({
      tone: 'warning',
      title: 'The email could not be sent',
      text: 'The invite is saved. Copy the link below and send it to them any way you like.',
      fetchLink: true,
    });
  });
});
