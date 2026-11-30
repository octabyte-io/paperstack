import type { AlertTone } from '@paperstack/ui/components/alert';
import type { PillTone } from '@paperstack/ui/components/pill';
import { z } from 'zod';
import type { ActionNote } from './action-note';
import { Problem, troubleBanner } from './form-problem';
import type { CreatedInvite } from './invite-form-state';
import type { Invite } from './team-list';

/** The words of Cancel's inline "are you sure" step: its button, the question and both answers. */
interface CancelConfirm {
  ask: string;
  question: string;
  text: string;
  confirm: string;
  back: string;
}

export const cancelConfirm: CancelConfirm = {
  ask: 'Cancel invite',
  question: 'Cancel this invite?',
  text: 'Its link stops working and it leaves the list.',
  confirm: 'Yes, cancel invite',
  back: 'Keep invite',
};

/** What an invite's details panel shows beyond the plain facts. */
interface InvitePanel {
  pill: { label: string; tone: PillTone };
  /** When the link expired, for an expired invite. */
  expiredOn: string | undefined;
}

/**
 * What the panel shows for `invite` beyond its facts. Pending and expired invites offer the same
 * actions (Resend, Copy invite link, Cancel); only the pill and an "expired on" line tell them apart.
 */
export function invitePanel(invite: Invite): InvitePanel {
  const expired = invite.status === 'expired';
  return {
    pill: expired ? { label: 'Expired', tone: 'danger' } : { label: 'Pending', tone: 'accent' },
    expiredOn: expired ? invite.expiresAt : undefined,
  };
}

/** The status pill an invite's row shows. */
export const inviteStatusPill = (invite: Invite) => invitePanel(invite).pill;

/** The note on top of a just-made invite, and whether the panel fetches a link to share at once. */
export interface MadeInviteNote {
  tone: AlertTone;
  title: string;
  text?: string;
  fetchLink: boolean;
}

const shareInstead =
  'The invite is saved. Copy the link below and send it to them any way you like.';

/**
 * What the panel says on top of the invite just made for `email`: sent, or why no email went. When
 * none went, the panel fetches a live link straight away for the owner to share. (Should a failed
 * email still arrive later, its link is dead by then; the shared one is the live one.)
 */
export function madeInviteNote(email: string, delivery: CreatedInvite['delivery']): MadeInviteNote {
  if (delivery.sent) return { tone: 'success', title: `Invite sent to ${email}`, fetchLink: false };
  return delivery.reason === 'not_set_up'
    ? {
        tone: 'info',
        title: "Email isn't set up on this server",
        text: shareInstead,
        fetchLink: true,
      }
    : {
        tone: 'warning',
        title: 'The email could not be sent',
        text: shareInstead,
        fetchLink: true,
      };
}

/** What `POST /api/v1/invites/:id/link` answers on success. */
const MadeLink = z.object({ link: z.string(), expiresAt: z.string() });

/** What the panel shows after Copy invite link. */
export type CopyLinkOutcome =
  { kind: 'made'; link: string; expiresAt: string; note: string } | NotDone;

/**
 * Turns the answer to Copy invite link (its status and body; status 0 when the api didn't answer)
 * into what the panel shows. `copied` says whether the browser put the link on the clipboard, or
 * `at-once` when the panel made the link by itself for an invite whose email didn't go.
 */
export function copyLinkOutcome(
  status: number,
  body: unknown,
  copied: boolean | 'at-once',
): CopyLinkOutcome {
  const made = MadeLink.safeParse(body);
  if (status === 200 && made.success) {
    if (copied === 'at-once') {
      return { kind: 'made', ...made.data, note: "This is the invite's only working link." };
    }
    const first = copied ? 'Copied.' : 'Copy the link below.';
    return {
      kind: 'made',
      ...made.data,
      note: `${first} The earlier link for this invite no longer works.`,
    };
  }
  return notDone(body, 'No link was made');
}

/** Why an action on an invite didn't happen: the invite is gone, or the api failed. */
interface NotDone extends ActionNote {
  kind: 'gone' | 'failed';
}

/** What the panel says when the api didn't do an invite action: `failed` titled `failedTitle`. */
function notDone(body: unknown, failedTitle: string): NotDone {
  if (Problem.safeParse(body).data?.code === 'invite_not_found') {
    return {
      kind: 'gone',
      tone: 'info',
      title: 'This invite no longer exists',
      text: 'Someone may have cancelled it or it was accepted. The list is now up to date.',
    };
  }
  return { kind: 'failed', ...troubleBanner(failedTitle, body) };
}

/** What the panel shows after Resend, with the tone of its note. */
export type ResendOutcome = ({ kind: 'sent' | 'refused' } & ActionNote) | NotDone;

const notResent =
  'Nothing was sent and the earlier link still works. To share a link another way, use Copy invite link.';

/**
 * Turns the answer to `POST /api/v1/invites/:id/resend` (its status and body; status 0 when the
 * api didn't answer) into what the panel shows: sent, or why not. When email isn't set up or didn't
 * go, the earlier link still works and Copy invite link is the way to share one.
 */
export function resendOutcome(status: number, body: unknown): ResendOutcome {
  if (status === 200) {
    return {
      kind: 'sent',
      tone: 'success',
      title: 'Invite sent again',
      text: 'The email has a new link. The earlier link no longer works.',
    };
  }
  const code = Problem.safeParse(body).data?.code;
  if (status === 409 && code === 'email_not_set_up') {
    return {
      kind: 'refused',
      tone: 'info',
      title: "Email isn't set up on this server",
      text: notResent,
    };
  }
  if (status === 502 && code === 'email_send_failed') {
    return {
      kind: 'refused',
      tone: 'warning',
      title: 'The email could not be sent',
      text: notResent,
    };
  }
  return notDone(body, 'The invite was not resent');
}

/** What the panel does after Cancel: close on success, else say why it wasn't cancelled. */
export type CancelOutcome = { kind: 'cancelled' } | NotDone;

/**
 * Turns the answer to `DELETE /api/v1/invites/:id` (its status and body; status 0 when the api
 * didn't answer) into what the panel does next.
 */
export function cancelOutcome(status: number, body: unknown): CancelOutcome {
  return status === 204 ? { kind: 'cancelled' } : notDone(body, 'The invite was not cancelled');
}
