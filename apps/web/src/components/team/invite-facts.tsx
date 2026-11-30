'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { Mail, Plus } from 'lucide-react';
import { formatMoment } from '@/time-format';
import { inviteStatusPill } from '@/invite-details';
import type { Invite } from '@/team-list';

/** An invite's round avatar: a dashed ring with an envelope, as nobody has joined yet. */
export function InviteAvatar({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full border border-dashed border-ink-3 text-ink-3 ${size === 'lg' ? 'size-9' : 'size-8'}`}
    >
      <Mail className="size-4" strokeWidth={1.75} />
    </span>
  );
}

/** The "+ Invite someone by email" row's avatar: a dashed ring with a plus. */
export function AddAvatar() {
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-accent text-accent"
    >
      <Plus className="size-4" strokeWidth={1.75} />
    </span>
  );
}

/** An invite's status as a pill: "Pending" or "Expired". */
export function InviteStatusPill({ invite }: { invite: Invite }) {
  const { label, tone } = inviteStatusPill(invite);
  return <Pill tone={tone}>{label}</Pill>;
}

/**
 * When an invite's link expires, in the viewer's own locale and time zone: the date, with the full
 * date and time on hover (or always, with `full`). An expiry lies ahead, so the relative wording
 * of other moments ("Just now", "Today") would mislead.
 */
export function InviteExpiry({ at, full = false }: { at: string; full?: boolean }) {
  const now = useNow();
  const date = now && formatMoment(at, now).full;
  const day =
    now && new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at));
  return (
    <time dateTime={at} title={date}>
      {full ? date : day}
    </time>
  );
}
