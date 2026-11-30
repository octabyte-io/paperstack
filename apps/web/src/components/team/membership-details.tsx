'use client';

import { Avatar } from '@paperstack/ui/components/avatar';
import { buttonVariants } from '@paperstack/ui/components/button';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { KeyRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { DeactivateMembership } from '@/components/team/deactivate-membership';
import { ActionNoteAlert } from '@/components/team/team-action';
import {
  DeactivatedPill,
  LastSignIn,
  RolePill,
  TeamMoment,
} from '@/components/team/membership-facts';
import { ReactivateMembership } from '@/components/team/reactivate-membership';
import { deactivateOffer, type DeactivateOutcome, type ReactivateOutcome } from '@/deactivation';
import type { ActionNote } from '@/action-note';
import { organizationTokensAddress } from '@/organization-access-tokens';
import { isDeactivated, type Membership } from '@/team-list';

/**
 * A person's details in the Team page's panel: who they are and their facts (the role always as a
 * plain label), built from the list item alone. At the bottom, for someone who may deactivate
 * people, Deactivate… or why it's missing (the Owner, yourself), or Reactivate for someone
 * deactivated. Once deactivated or reactivated, `onSwitched` swaps in their new row and a note says
 * so; a person gone meanwhile calls `onChanged`.
 */
export function MembershipDetails({
  membership,
  isYou,
  canDeactivate,
  canSeeAccessTokens,
  onSwitched,
  onChanged,
}: {
  membership: Membership;
  /** Whether this is the signed-in person. */
  isYou: boolean;
  /** Whether the signed-in person may deactivate and reactivate people (`team.deactivate`). */
  canDeactivate: boolean;
  /** Whether the signed-in person may see everyone's access tokens (`accessTokens.manageAll`). */
  canSeeAccessTokens: boolean;
  onSwitched: (membership: Membership) => void;
  onChanged: () => void;
}) {
  const [note, setNote] = useState<ActionNote>();
  const offer = deactivateOffer(membership, { isYou, canDeactivate });

  const onOutcome = (outcome: DeactivateOutcome | ReactivateOutcome) => {
    setNote(outcome.note);
    if ('membership' in outcome) onSwitched(outcome.membership);
    if (outcome.kind === 'gone') onChanged();
  };

  return (
    <>
      <div className="flex items-center gap-3 pt-3 pb-4">
        <Avatar name={membership.name} size="lg" dimmed={isDeactivated(membership)} />
        <div className="min-w-0">
          <h2 className="text-base leading-snug font-semibold break-words">{membership.name}</h2>
          <div className="text-xs break-all text-ink-3">{membership.email}</div>
          {isDeactivated(membership) && (
            <div className="mt-1">
              <DeactivatedPill />
            </div>
          )}
        </div>
      </div>
      <Facts>
        <Fact name="Role">
          <RolePill role={membership.role} />
        </Fact>
        <Fact name="Joined">
          <TeamMoment at={membership.joinedAt} />
        </Fact>
        <Fact name="Last sign-in">
          <LastSignIn membership={membership} />
        </Fact>
        {isDeactivated(membership) && (
          <Fact name="Deactivated">
            <TeamMoment at={membership.deactivatedAt} />
          </Fact>
        )}
      </Facts>
      {canSeeAccessTokens && (
        <Link
          href={organizationTokensAddress(membership.id)}
          className={buttonVariants({ size: 'lg', className: 'mt-3 w-full' })}
        >
          <KeyRound aria-hidden />
          See their access tokens
        </Link>
      )}
      {(offer.kind !== 'none' || note) && (
        <div className="mt-3 space-y-3">
          {offer.kind === 'offer' && (
            <DeactivateMembership membership={membership} onOutcome={onOutcome} />
          )}
          {offer.kind === 'reactivate' && (
            <ReactivateMembership membership={membership} onOutcome={onOutcome} />
          )}
          {offer.kind === 'why' && <p className="text-label text-ink-3">{offer.text}</p>}
          <ActionNoteAlert note={note} />
        </div>
      )}
    </>
  );
}
