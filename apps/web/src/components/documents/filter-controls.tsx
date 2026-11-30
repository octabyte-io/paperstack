import type { ComponentProps } from 'react';

// The text box the filter field's drop-down steps share, so they look the same.

/** A text box inside the filter's drop-down, such as "Find a teammate…". */
export function FilterInput(props: Omit<ComponentProps<'input'>, 'className'>) {
  return (
    <input
      {...props}
      className="h-8 w-full min-w-0 rounded-ctl border border-line bg-surface px-2.5 outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/25"
    />
  );
}
