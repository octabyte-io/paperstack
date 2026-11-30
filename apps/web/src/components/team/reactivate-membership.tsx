'use client';

import { Button } from '@paperstack/ui/components/button';
import { LoaderCircle, UserCheck } from 'lucide-react';
import { useApiAction } from '@/components/api-action';
import { type ReactivateOutcome, reactivateOutcome } from '@/deactivation';
import type { Membership } from '@/team-list';

/**
 * Reactivate: one click, no "are you sure", since it's harmless. Hands what came of it to
 * `onOutcome`: the person's row, active again, with a note, or a note saying why nothing changed.
 */
export function ReactivateMembership({
  membership,
  onOutcome,
}: {
  membership: Membership;
  onOutcome: (outcome: ReactivateOutcome) => void;
}) {
  const { busy, run } = useApiAction(
    (api) =>
      api.POST('/api/v1/memberships/{id}/reactivate', {
        params: { path: { id: membership.id } },
      }),
    reactivateOutcome,
    onOutcome,
  );

  return (
    <Button variant="primary" size="lg" disabled={busy} onClick={run} className="w-full">
      {busy ? <LoaderCircle className="animate-spin" /> : <UserCheck aria-hidden />}
      Reactivate
    </Button>
  );
}
