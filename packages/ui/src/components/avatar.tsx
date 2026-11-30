import { cn } from 'cn';

const sizes = {
  sm: 'size-5 text-[0.5625rem]',
  md: 'size-8 text-xs',
  lg: 'size-9 text-xs',
};

/** Up to two letters for a name: the first letter of its first two words ("Jane Müller" → "JM"). */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('');
}

/** A person's round avatar with their initials; `dimmed` greys it, for someone who can't sign in. */
export function Avatar({
  name,
  size = 'md',
  dimmed = false,
}: {
  name: string;
  size?: keyof typeof sizes;
  dimmed?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-accent/15 font-semibold text-accent',
        sizes[size],
        dimmed && 'opacity-50 grayscale',
      )}
    >
      {initials(name)}
    </span>
  );
}
