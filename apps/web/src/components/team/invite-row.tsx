'use client';

import { ListRow } from '@paperstack/ui/components/list-row';
import {
  AddAvatar,
  InviteAvatar,
  InviteExpiry,
  InviteStatusPill,
} from '@/components/team/invite-facts';
import { TeamMoment } from '@/components/team/membership-facts';
import { teamRowGrid } from '@/components/team/team-table';
import { roleFacts } from '@/roles';
import type { Invite } from '@/team-list';

/**
 * One invite on the Team list: envelope avatar, email, the role it joins as (a plain label: to fix
 * a wrong role, cancel and invite again) and who invited, its status, when it was sent and when
 * its link expires. Clicking it, or Enter on it, opens the invite's details.
 */
export function InviteRow({
  invite,
  onOpen,
  open,
}: {
  invite: Invite;
  onOpen: (invite: Invite) => void;
  open: boolean;
}) {
  return (
    <ListRow
      data-invite={invite.id}
      open={open}
      onOpen={() => {
        onOpen(invite);
      }}
      className={teamRowGrid}
    >
      <div role="cell" className="flex min-w-0 items-center gap-3">
        <InviteAvatar />
        <div className="min-w-0">
          <div className="truncate font-medium" title={invite.email}>
            {invite.email}
          </div>
          <div className="truncate text-xs text-ink-3">
            Joins as {roleFacts(invite.role).name} · invited by {invite.invitedBy.name}
          </div>
        </div>
      </div>
      <div role="cell">
        <InviteStatusPill invite={invite} />
      </div>
      <div role="cell" className="hidden text-ink-2 md:block">
        Sent <TeamMoment at={invite.sentAt} />
      </div>
      <div role="cell" className="hidden truncate text-ink-2 md:block">
        {invite.status === 'expired' ? 'Expired' : 'Expires'} <InviteExpiry at={invite.expiresAt} />
      </div>
    </ListRow>
  );
}

/** The Team list's last row, "+ Invite someone by email": opens the invite form. */
export function AddInviteRow({ onOpen, open }: { onOpen: () => void; open: boolean }) {
  return (
    <ListRow data-add="" open={open} onOpen={onOpen} className="flex items-center gap-3">
      <div role="cell" className="flex items-center gap-3 font-medium text-accent">
        <AddAvatar />+ Invite someone by email
      </div>
    </ListRow>
  );
}
