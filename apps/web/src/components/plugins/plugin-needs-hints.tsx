import { cn } from '@paperstack/ui/lib/cn';
import { CornerLeftUp, Link2, type LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { andList } from '@/and-list';
import { needLabel, type Plugin } from '@/plugin-list';

/** One grey hint line under a plugin's name, read out as `label`, its full `text` on hover. */
function Hint({
  label,
  icon: Icon,
  text,
  children,
}: {
  label: string;
  icon: LucideIcon;
  text: string;
  children: ReactNode;
}) {
  return (
    <span
      role="note"
      aria-label={label}
      title={text}
      className="mt-0.5 block truncate text-xs text-ink-3"
    >
      <Icon aria-hidden className="mr-1 inline size-3 align-[-2px]" strokeWidth={1.75} />
      {children}
    </span>
  );
}

/**
 * The hint lines under a plugin's name in the table: the plugins it needs, with the versions that
 * will do ("Needs OCR >=1.2.0", those not met in amber), and the installed plugins that need it
 * ("Needed by AI"). Nothing for a plugin that needs none and none needs.
 */
export function PluginNeedsHints({ plugin }: { plugin: Plugin }) {
  const { requires, unmetNeeds, neededBy } = plugin;
  const unmet = new Set(unmetNeeds.map(({ name }) => name));
  const needs = requires.map(needLabel);
  const dependents = andList(neededBy.map(({ displayName }) => displayName));
  return (
    <>
      {requires.length > 0 && (
        <Hint label="Needs" icon={Link2} text={`Needs ${needs.join(', ')}`}>
          Needs{' '}
          {requires.map((need, index) => (
            <Fragment key={need.name}>
              {index > 0 && ', '}
              <span className={cn(unmet.has(need.name) && 'text-warning')}>{needs[index]}</span>
            </Fragment>
          ))}
        </Hint>
      )}
      {neededBy.length > 0 && (
        <Hint label="Needed by" icon={CornerLeftUp} text={`Needed by ${dependents}`}>
          Needed by {dependents}
        </Hint>
      )}
    </>
  );
}
