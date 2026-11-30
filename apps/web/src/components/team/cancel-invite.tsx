'use client';

import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { X } from 'lucide-react';
import { useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { ActionNoteAlert } from '@/components/team/team-action';
import { type CancelOutcome, cancelConfirm, cancelOutcome } from '@/invite-details';
import type { Invite } from '@/team-list';

/**
 * Cancel, with its inline "are you sure". Once cancelled `onCancelled` closes the panel and
 * refreshes the list; a gone invite refreshes the list (`onChanged`) and says so.
 */
export function CancelInvite({
  invite,
  onCancelled,
  onChanged,
}: {
  invite: Invite;
  onCancelled: (id: string) => void;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Exclude<CancelOutcome, { kind: 'cancelled' }>>();

  const onConfirm = () => {
    setBusy(true);
    void runApiAction(
      (api) => api.DELETE('/api/v1/invites/{id}', { params: { path: { id: invite.id } } }),
      cancelOutcome,
    ).then((result) => {
      setBusy(false);
      if (result.kind === 'cancelled') {
        onCancelled(invite.id);
        return;
      }
      setOutcome(result);
      if (result.kind === 'gone') onChanged();
    });
  };

  return (
    <div className="mt-3 space-y-3">
      <InlineConfirm
        label={cancelConfirm.ask}
        icon={<X aria-hidden />}
        question={cancelConfirm.question}
        confirmLabel={cancelConfirm.confirm}
        backLabel={cancelConfirm.back}
        busy={busy}
        onConfirm={onConfirm}
      >
        {cancelConfirm.text}
      </InlineConfirm>
      <ActionNoteAlert note={outcome} />
    </div>
  );
}
