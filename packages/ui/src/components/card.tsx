import { cn } from 'cn';
import type { ComponentProps } from 'react';

/** A solid content card (never glass: glass is only for the frame). */
export function Card({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      className={cn('rounded-panel border border-line bg-surface shadow-sm', className)}
      {...props}
    />
  );
}
