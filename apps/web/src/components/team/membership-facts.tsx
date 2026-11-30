'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { type Role, roleFacts } from '@/roles';
import { formatMoment } from '@/time-format';
import type { Membership } from '@/team-list';

/** A role as a coloured pill. */
export function RolePill({ role }: { role: Role }) {
  const { name, tone } = roleFacts(role);
  return <Pill tone={tone}>{name}</Pill>;
}

/** Marks a deactivated person, where an active one's role picker or role would be. */
export function DeactivatedPill() {
  return <Pill tone="neutral">Deactivated</Pill>;
}

/**
 * A moment on the Team page (when someone joined or last signed in, when an invite was sent),
 * worded in the viewer's own clock, locale and time zone, with the full date and time on hover.
 */
export function TeamMoment({ at, className = '' }: { at: string; className?: string }) {
  const now = useNow();
  const moment = now && formatMoment(at, now);
  return (
    <time dateTime={at} title={moment?.full} className={className}>
      {moment?.label}
    </time>
  );
}

/** When the person last signed in, or "Never signed in". */
export function LastSignIn({
  membership,
  className,
}: {
  membership: Membership;
  className?: string;
}) {
  return membership.lastSignedInAt === null ? (
    <span className={className}>Never signed in</span>
  ) : (
    <TeamMoment at={membership.lastSignedInAt} className={className} />
  );
}

/** Since when the person is deactivated: "Deactivated" and the moment. */
export function DeactivatedSince({ at, className = '' }: { at: string; className?: string }) {
  return (
    <span className={className}>
      Deactivated <TeamMoment at={at} />
    </span>
  );
}
