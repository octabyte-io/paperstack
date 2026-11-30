import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import type { ComponentProps } from 'react';

const iconButtonVariants = cva(
  'grid shrink-0 place-items-center rounded-ctl outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50',
  {
    variants: {
      size: {
        /** Inside a field or a menu, such as Back or Clear the filter. */
        sm: 'size-7 text-ink-3',
        /** In the top bar, as tall as its other controls, such as the phone's search magnifier. */
        md: 'size-9 text-ink-2',
      },
    },
    defaultVariants: { size: 'sm' },
  },
);

/** A square button showing only an icon; name it with `aria-label` (and `title` for a tooltip). */
export function IconButton({
  size,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & VariantProps<typeof iconButtonVariants>) {
  return (
    <button type="button" {...props} className={cn(iconButtonVariants({ size, className }))} />
  );
}
