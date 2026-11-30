import type { ComponentProps, ReactNode } from 'react';

const tones = {
  accent: 'bg-accent/12 text-accent',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/12 text-warning',
  danger: 'bg-danger/12 text-danger',
  neutral: 'bg-hover text-ink-2',
};

/** The colour of a pill. */
export type PillTone = keyof typeof tones;

const shape =
  'inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium whitespace-nowrap';

/**
 * A small rounded tag naming a state or kind, such as a role ("Owner") or "Expired"; `title` is
 * shown on hover, for a pill whose short text needs spelling out.
 */
export function Pill({
  tone = 'neutral',
  title,
  children,
}: {
  tone?: PillTone;
  title?: string | undefined;
  children: ReactNode;
}) {
  return (
    <span title={title} className={`${shape} ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * A pill that is a link, such as "Restored from v1" jumping to that version: ringed, and turning
 * the accent colour on hover and focus.
 */
export function PillLink({
  tone = 'neutral',
  className = '',
  ...link
}: ComponentProps<'a'> & { tone?: PillTone }) {
  return (
    <a
      {...link}
      className={`${shape} ${tones[tone]} ring-1 ring-line hover:text-accent hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${className}`}
    />
  );
}
