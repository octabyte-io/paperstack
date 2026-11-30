'use client';

import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { UserMinus } from 'lucide-react';
import { useApiAction } from '@/components/api-action';
import { deactivateConfirm, type DeactivateOutcome, deactivateOutcome } from '@/deactivation';
import type { Membership } from '@/team-list';

/**
 * Deactivate…, with its red in-panel "are you sure". Hands what came of it to `onOutcome`: the
 * person's new row with a note, or a note saying why nothing changed.
 */
export function DeactivateMembership({
  membership,
  onOutcome,
}: {
  membership: Membership;
  onOutcome: (outcome: DeactivateOutcome) => void;
}) {
  const words = deactivateConfirm(membership.name);
  const { busy, run } = useApiAction(
    (api) =>
      api.POST('/api/v1/memberships/{id}/deactivate', {
        params: { path: { id: membership.id } },
      }),
    deactivateOutcome,
    onOutcome,
  );

  return (
    <InlineConfirm
      label={words.ask}
      icon={<UserMinus aria-hidden />}
      question={words.question}
      confirmLabel={words.confirm}
      backLabel={words.back}
      busy={busy}
      danger
      onConfirm={run}
    >
      {words.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </InlineConfirm>
  );
}
