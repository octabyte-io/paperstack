'use client';

import { Button } from '@paperstack/ui/components/button';
import { LoaderCircle, Send } from 'lucide-react';
import { useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { ActionNoteAlert } from '@/components/team/team-action';
import { type ResendOutcome, resendOutcome } from '@/invite-details';
import type { Invite } from '@/team-list';

/**
 * Resend: emails the invite again with a new link and a fresh 7 days, then says it was sent, or why
 * not (pointing to Copy invite link). A sent or gone invite refreshes the list (`onChanged`).
 */
export function ResendInvite({ invite, onChanged }: { invite: Invite; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ResendOutcome>();

  const onResend = () => {
    setBusy(true);
    setOutcome(undefined);
    void runApiAction(
      (api) => api.POST('/api/v1/invites/{id}/resend', { params: { path: { id: invite.id } } }),
      resendOutcome,
    ).then((result) => {
      setBusy(false);
      setOutcome(result);
      // A new link moves the expiry and the sent time; a gone invite leaves the list.
      if (result.kind === 'sent' || result.kind === 'gone') onChanged();
    });
  };

  return (
    <div className="mt-4 space-y-3">
      <Button variant="primary" size="lg" disabled={busy} onClick={onResend} className="w-full">
        {busy ? <LoaderCircle className="animate-spin" /> : <Send aria-hidden />}
        Resend
      </Button>
      <ActionNoteAlert note={outcome} />
    </div>
  );
}
