'use client';

import { Avatar } from '@paperstack/ui/components/avatar';
import { ListRow } from '@paperstack/ui/components/list-row';
import { cn } from '@paperstack/ui/lib/cn';
import { KeyRound } from 'lucide-react';
import Link from 'next/link';
import {
  DeactivatedPill,
  DeactivatedSince,
  LastSignIn,
  TeamMoment,
} from '@/components/team/membership-facts';
import { RoleControl } from '@/components/team/role-control';
import { teamRowGrid } from '@/components/team/team-table';
import { organizationTokensAddress } from '@/organization-access-tokens';
import { isDeactivated, type Membership } from '@/team-list';

/**
 * One person on the Team list: avatar, name and email, role, when they joined and last signed in.
 * Clicking the row, or Enter on it, opens the person's details; its only button is the role
 * picker, for someone who may change this person's role, and its only link "See their access
 * tokens", for someone who may manage everyone's tokens. A deactivated person keeps their place,
 * greyed, with a "Deactivated" pill instead of the role and since when instead of the last sign-in.
 */
export function MembershipRow({
  membership,
  onOpen,
  open,
  isYou,
  canChangeRole,
  canSeeAccessTokens,
  onRoleChanged,
}: {
  membership: Membership;
  onOpen: (membership: Membership) => void;
  open: boolean;
  /** Whether this is the signed-in person. */
  isYou: boolean;
  /** Whether the signed-in person may change roles (`team.changeRole`). */
  canChangeRole: boolean;
  /** Whether the signed-in person may manage everyone's access tokens (`accessTokens.manageAll`). */
  canSeeAccessTokens: boolean;
  onRoleChanged: (membership: Membership, role: Membership['role']) => void;
}) {
  const deactivated = isDeactivated(membership);
  return (
    <ListRow
      data-membership={membership.id}
      data-deactivated={deactivated ? '' : undefined}
      open={open}
      onOpen={() => {
        onOpen(membership);
      }}
      className={teamRowGrid}
    >
      <div
        role="cell"
        className={cn('flex min-w-0 items-center gap-3', deactivated && 'text-ink-3')}
      >
        <Avatar name={membership.name} dimmed={deactivated} />
        <div className="min-w-0">
          <div className="truncate font-medium" title={membership.name}>
            {membership.name}
          </div>
          <div className="truncate text-xs text-ink-3" title={membership.email}>
            {membership.email}
          </div>
          {canSeeAccessTokens && (
            <Link
              href={organizationTokensAddress(membership.id)}
              className="mt-0.5 inline-flex items-center gap-1 rounded-sm text-xs whitespace-nowrap text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
              onClick={(event) => {
                // The row around it opens the person's details on a click; this link leaves instead.
                event.stopPropagation();
              }}
            >
              <KeyRound aria-hidden className="size-3.5" />
              See their access tokens
            </Link>
          )}
        </div>
      </div>
      {deactivated ? (
        <div role="cell">
          <DeactivatedPill />
        </div>
      ) : (
        <RoleControl
          membership={membership}
          isYou={isYou}
          canChangeRole={canChangeRole}
          onChanged={onRoleChanged}
        />
      )}
      <div role="cell" className="hidden text-ink-2 md:block">
        <TeamMoment at={membership.joinedAt} />
      </div>
      <div role="cell" className="hidden text-ink-2 md:block">
        {isDeactivated(membership) ? (
          <DeactivatedSince at={membership.deactivatedAt} />
        ) : (
          <LastSignIn membership={membership} />
        )}
      </div>
    </ListRow>
  );
}
