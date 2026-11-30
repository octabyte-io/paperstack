import { ThemeSwitch } from '@paperstack/ui/components/theme-switch';
import type { ReactNode } from 'react';

/**
 * The shared base of the frames outside the app: the app background behind everything and a theme
 * switch in the top-right corner. `className` lays out the content.
 */
export function BackdropFrame({ children, className }: { children: ReactNode; className: string }) {
  return (
    <div className={className}>
      <div aria-hidden className="fixed inset-0 -z-10 app-bg" />
      <div className="fixed top-4 right-4">
        <ThemeSwitch />
      </div>
      {children}
    </div>
  );
}
