import { BackdropFrame } from '@paperstack/ui/components/backdrop-frame';
import type { ReactNode } from 'react';

/**
 * A Frost frame for wide pages outside the app: the app background, a theme switch in the top-right
 * corner, the content centred and a footer under it.
 */
export function PublicShell({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  return (
    <BackdropFrame className="mx-auto flex min-h-dvh max-w-5xl flex-col justify-center px-4 py-16">
      <main>{children}</main>
      <footer className="mt-6 text-center text-xs text-ink-3">{footer}</footer>
    </BackdropFrame>
  );
}
