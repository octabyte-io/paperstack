import { BackdropFrame } from '@paperstack/ui/components/backdrop-frame';
import { Card } from '@paperstack/ui/components/card';
import type { ReactNode } from 'react';

/**
 * A Frost frame for short messages outside the app: the app background, a theme switch in the
 * top-right corner and one solid content card in the middle.
 */
export function SingleCardShell({ children }: { children: ReactNode }) {
  return (
    <BackdropFrame className="flex min-h-dvh flex-col items-center justify-center p-4">
      <main className="w-full max-w-lg">
        <Card className="overflow-hidden">{children}</Card>
      </main>
    </BackdropFrame>
  );
}
