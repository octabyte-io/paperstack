import { Avatar } from '@paperstack/ui/components/avatar';
import { cn } from '@paperstack/ui/lib/cn';
import type { components } from '@/lib/api/schema.gen';

/** A user as a document names them: id, name and whether they are deactivated. */
export type UserRef = components['schemas']['UserRef'];

/**
 * A user a document names (who uploaded, last changed or deleted it): their initials circle and
 * name. A deactivated user is greyed, with a small "Deactivated" after the name; `compact` (tight
 * spots such as table cells) keeps that word to the hover text.
 */
export function NamedUser({ user, compact = false }: { user: UserRef; compact?: boolean }) {
  const { name, deactivated } = user;
  return (
    <span
      className="inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle"
      title={deactivated && compact ? 'Deactivated' : undefined}
    >
      <Avatar name={name} size="sm" dimmed={deactivated} />
      <span className={cn('truncate', deactivated && 'text-ink-3')}>{name}</span>
      {deactivated && !compact && (
        <span className="shrink-0 text-xs whitespace-nowrap text-ink-3">· Deactivated</span>
      )}
    </span>
  );
}

/** A user as a solid chip: the {@link NamedUser} on a rounded pill, as user field values show. */
export function UserChip({ user }: { user: components['schemas']['UserRef'] }) {
  return (
    <span className="inline-flex max-w-full rounded-full bg-hover py-0.5 pr-2 pl-0.5">
      <NamedUser user={user} />
    </span>
  );
}
