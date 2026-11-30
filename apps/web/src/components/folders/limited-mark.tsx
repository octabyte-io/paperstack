import { Pill } from '@paperstack/ui/components/pill';
import { Users } from 'lucide-react';

const meaning = 'Limited: only its people with access, and the Owner and Admins, can see it';

/**
 * The small people icon marking a limited folder in the sidebar tree, the trail and the folder
 * list: read as "Limited" by screen readers, with what it means on hover.
 */
export function LimitedMark({ className = 'size-3.5' }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Limited"
      title={meaning}
      className="inline-flex shrink-0 text-ink-3"
    >
      <Users aria-hidden className={className} strokeWidth={1.75} />
    </span>
  );
}

/** The "Limited" tag beside a limited folder's title; it stays a whole word, also on phones. */
export function LimitedTag() {
  return <Pill title={meaning}>Limited</Pill>;
}
