import { cn } from 'cn';
import { Check, Circle } from 'lucide-react';

/** One rule in a {@link RuleChecklist}: what it asks, and whether what was typed meets it. */
export interface RuleCheck {
  label: string;
  met: boolean;
}

/**
 * A live checklist of rules under a field, each ticking green once met (say "At least 12
 * characters" under a new password). A hint only: it never blocks sending, and the field's own
 * error still says what the server refused.
 */
export function RuleChecklist({
  rules,
  label,
  spoken = { met: 'done', unmet: 'not yet' },
  className,
}: {
  rules: RuleCheck[];
  /** What the list is, for screen readers, such as "Password rules". */
  label: string;
  /** What screen readers hear after a met and an unmet line; "done" and "not yet" when not given. */
  spoken?: { met: string; unmet: string };
  className?: string;
}) {
  return (
    <ul aria-label={label} className={cn('space-y-1 text-label', className)}>
      {rules.map((rule) => {
        const Icon = rule.met ? Check : Circle;
        return (
          <li
            key={rule.label}
            className={cn(
              'flex items-center gap-1.5 transition-colors',
              rule.met ? 'text-success' : 'text-ink-3',
            )}
          >
            <Icon
              aria-hidden
              className={cn('size-3.5 shrink-0', !rule.met && 'scale-75')}
              strokeWidth={rule.met ? 2.25 : 1.75}
            />
            {rule.label}
            <span className="sr-only">: {rule.met ? spoken.met : spoken.unmet}</span>
          </li>
        );
      })}
    </ul>
  );
}
