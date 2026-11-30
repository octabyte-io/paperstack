import { Avatar } from '@paperstack/ui/components/avatar';
import { Pill } from '@paperstack/ui/components/pill';
import { Bot, Puzzle, UserX } from 'lucide-react';
import { type AuditEntry, doerName } from '@/audit-entry';

const boxes = { sm: 'size-5', md: 'size-8' } as const;
const icons = { sm: 'size-3', md: 'size-4' } as const;

/** The icon and colours of each doer that isn't a person. */
const looks = {
  system: { Icon: Bot, colors: 'bg-hover text-ink-2' },
  not_signed_in: { Icon: UserX, colors: 'bg-warning/12 text-warning' },
  plugin: { Icon: Puzzle, colors: 'bg-accent/12 text-accent' },
} as const;

/**
 * The doer's round avatar: a person's initials (from the name saved with the entry), a robot for
 * System, a crossed-out person for someone not signed in, a puzzle piece for a plugin.
 */
export function DoerAvatar({
  doer,
  size = 'md',
}: {
  doer: AuditEntry['doer'];
  size?: keyof typeof boxes;
}) {
  if (doer.kind === 'person') return <Avatar name={doerName(doer)} size={size} />;
  const { Icon, colors } = looks[doer.kind];
  return (
    <span
      aria-hidden
      className={`grid ${boxes[size]} shrink-0 place-items-center rounded-full ${colors}`}
    >
      <Icon className={icons[size]} strokeWidth={1.75} />
    </span>
  );
}

/** The doer's name as the Who column shows it, with a "Plugin" badge after a plugin's. */
export function DoerName({ doer }: { doer: AuditEntry['doer'] }) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
      <span className="truncate">{doerName(doer)}</span>
      {doer.kind === 'plugin' && <Pill tone="accent">Plugin</Pill>}
    </span>
  );
}
