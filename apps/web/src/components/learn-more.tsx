import { cn } from '@paperstack/ui/lib/cn';
import { ArrowUpRight } from 'lucide-react';
import { guideLink } from '@/guide-link';
import type { GuideTarget } from '@/learn-more';

/**
 * A small, quiet "Learn more" link opening the User guide part `target` names, for the running
 * version, in a new tab. Screen readers hear what it is about, as a page may hold more than one.
 */
export function LearnMore({ target, className }: { target: GuideTarget; className?: string }) {
  return (
    <a
      href={guideLink(target.page, target.heading)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Learn more about ${target.topic} (opens in a new tab)`}
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-sm text-xs font-normal tracking-normal whitespace-nowrap text-ink-3 normal-case underline-offset-2 hover:text-accent hover:underline',
        className,
      )}
    >
      Learn more
      <ArrowUpRight aria-hidden className="size-3" strokeWidth={1.75} />
    </a>
  );
}
