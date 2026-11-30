'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { TextField } from '@paperstack/ui/components/text-field';
import { Check, Copy, Link2, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { copyToClipboard } from '@/clipboard';
import { CancelInvite } from '@/components/team/cancel-invite';
import { runApiAction } from '@/components/api-action';
import { ActionNoteAlert } from '@/components/team/team-action';
import { InviteAvatar, InviteExpiry, InviteStatusPill } from '@/components/team/invite-facts';
import { TeamMoment, RolePill } from '@/components/team/membership-facts';
import { ResendInvite } from '@/components/team/resend-invite';
import {
  type CopyLinkOutcome,
  copyLinkOutcome,
  invitePanel,
  type MadeInviteNote,
} from '@/invite-details';
import type { Invite } from '@/team-list';

/**
 * Asks the api for a new live link for invite `id` and copies it, unless the panel makes it by
 * itself (`atOnce`): what the panel shows next.
 */
function makeLink(id: string, atOnce: boolean): Promise<CopyLinkOutcome> {
  return runApiAction(
    (api) => api.POST('/api/v1/invites/{id}/link', { params: { path: { id } } }),
    async (status, body) => {
      if (atOnce) return copyLinkOutcome(status, body, 'at-once');
      const made = copyLinkOutcome(status, body, true);
      if (made.kind !== 'made' || (await copyToClipboard(made.link))) return made;
      return copyLinkOutcome(status, body, false);
    },
  );
}

/** The Copy button inside the link field: copies the link shown, making no new one. */
function CopyShownLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      aria-label="Copy"
      title={copied ? 'Copied' : 'Copy'}
      onClick={() => {
        void copyToClipboard(link).then(setCopied);
      }}
      className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-ctl text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      <Icon className="size-4" strokeWidth={1.75} />
    </button>
  );
}

/**
 * Copy invite link and what it made: the link in a read-only field with a Copy button, or why there
 * is none. With `atOnce` (a just-made invite whose email didn't go) a link is made straight away.
 */
function CopyLink({
  invite,
  atOnce,
  onChanged,
}: {
  invite: Invite;
  atOnce: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(atOnce);
  const [outcome, setOutcome] = useState<CopyLinkOutcome>();

  const fetchLink = useCallback(
    (byItself: boolean) => {
      setBusy(true);
      void makeLink(invite.id, byItself).then((result) => {
        setBusy(false);
        setOutcome(result);
        // A new link moves the expiry; a gone invite leaves the list.
        if (result.kind !== 'failed') onChanged();
      });
    },
    [invite.id, onChanged],
  );

  // Once only, even when React runs effects twice: a second link would kill the first.
  const fetchedAtOnce = useRef(false);
  useEffect(() => {
    if (!atOnce || fetchedAtOnce.current) return;
    fetchedAtOnce.current = true;
    fetchLink(true);
  }, [atOnce, fetchLink]);

  return (
    <div className="mt-3 space-y-3">
      <Button
        size="lg"
        disabled={busy}
        onClick={() => {
          fetchLink(false);
        }}
        className="w-full"
      >
        {busy ? <LoaderCircle className="animate-spin" /> : <Link2 aria-hidden />}
        Copy invite link
      </Button>
      {outcome?.kind === 'made' && (
        <>
          <TextField
            name="link"
            label="Invite link"
            value={outcome.link}
            readOnly
            hint={outcome.note}
            action={<CopyShownLink key={outcome.link} link={outcome.link} />}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
          <p className="text-label text-ink-2">
            Works once, until <InviteExpiry at={outcome.expiresAt} full />.
          </p>
        </>
      )}
      <ActionNoteAlert note={outcome?.kind === 'made' ? undefined : outcome} />
    </div>
  );
}

/**
 * An invite's details in the Team page's panel: its email and facts (with an "expired on" line
 * when expired), Resend, Copy invite link and Cancel. `note` shows on top of an invite just made,
 * which makes a link at once when its email didn't go; `onChanged` refreshes the list after a new
 * link or when the invite is gone; `onCancelled` closes the panel and refreshes the list once it is
 * cancelled.
 */
export function InviteDetails({
  invite,
  note,
  onChanged,
  onCancelled,
}: {
  invite: Invite;
  note?: MadeInviteNote;
  onChanged: () => void;
  onCancelled: (id: string) => void;
}) {
  const { expiredOn } = invitePanel(invite);
  return (
    <>
      {note !== undefined && (
        <div className="pt-3">
          <Alert tone={note.tone} title={note.title}>
            {note.text}
          </Alert>
        </div>
      )}
      <div className="flex items-center gap-3 pt-3 pb-4">
        <InviteAvatar size="lg" />
        <h2 className="min-w-0 text-base leading-snug font-semibold break-all">{invite.email}</h2>
      </div>
      <Facts>
        <Fact name="Status">
          <InviteStatusPill invite={invite} />
        </Fact>
        <Fact name="Role">
          <RolePill role={invite.role} />
        </Fact>
        <Fact name="Invited by">{invite.invitedBy.name}</Fact>
        <Fact name="Sent">
          <TeamMoment at={invite.sentAt} />
        </Fact>
        <Fact name={expiredOn === undefined ? 'Expires' : 'Expired on'}>
          <InviteExpiry at={invite.expiresAt} full />
        </Fact>
      </Facts>
      <ResendInvite invite={invite} onChanged={onChanged} />
      <CopyLink invite={invite} atOnce={note?.fetchLink ?? false} onChanged={onChanged} />
      <CancelInvite invite={invite} onCancelled={onCancelled} onChanged={onChanged} />
    </>
  );
}
