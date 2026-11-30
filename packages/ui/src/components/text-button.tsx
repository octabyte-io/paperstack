import { cn } from 'cn';
import type { ComponentProps } from 'react';

/** A small accent text button on a form field's line, such as "Use default" or "Replace". */
export function TextButton({ className, ...props }: Omit<ComponentProps<'button'>, 'type'>) {
  return (
    <button
      type="button"
      className={cn(
        'rounded-ctl text-xs text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60',
        className,
      )}
      {...props}
    />
  );
}
