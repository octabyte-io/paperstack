import Link from 'next/link';
import type { ReactNode } from 'react';
import { LimitedMark } from '@/components/folders/limited-mark';
import { backStep, type TrailStep } from '@/folder-tree';

const stepLink =
  'min-w-0 truncate rounded-ctl outline-none hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent/50';

/** One step of a trail: a "›" before it unless it is the `first`, then the step itself. */
export function TrailStep({
  first,
  as: Tag = 'span',
  className = '',
  children,
}: {
  first: boolean;
  as?: 'li' | 'span';
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag className={`flex min-w-0 items-center gap-1 ${className}`}>
      {!first && (
        <span aria-hidden className="shrink-0">
          ›
        </span>
      )}
      {children}
    </Tag>
  );
}

/**
 * Where the open folder sits, above its title: every place above it as a link, each cut short with
 * "…" when long (full name on hover). Phones show only "‹ <parent>", a link one level up.
 */
export function FolderTrail({ trail }: { trail: readonly TrailStep[] }) {
  const back = backStep(trail);
  if (!back) return null;
  return (
    <nav aria-label="Folder trail" className="min-w-0">
      <ol className="hidden min-w-0 items-center gap-1 md:flex">
        {trail.map((step, index) => (
          <TrailStep key={step.href} as="li" first={index === 0} className="max-w-48">
            <Link href={step.href} title={step.label} className={stepLink}>
              {step.label}
            </Link>
            {step.limited && <LimitedMark className="size-3" />}
          </TrailStep>
        ))}
      </ol>
      <Link
        href={back.href}
        aria-label={`Back to ${back.label}`}
        title={back.label}
        className={`flex max-w-64 items-center gap-0.5 md:hidden ${stepLink}`}
      >
        <span aria-hidden className="shrink-0 text-sm leading-none">
          ‹
        </span>
        <span className="truncate">{back.label}</span>
        {back.limited && <LimitedMark className="ml-0.5 size-3" />}
      </Link>
    </nav>
  );
}
