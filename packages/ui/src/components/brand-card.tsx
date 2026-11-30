import { BrandMark } from '@paperstack/ui/components/brand-mark';
import { Card } from '@paperstack/ui/components/card';
import type { ReactNode } from 'react';

/** The logo above one centred solid card, as on Sign in; full width on phones. */
export function BrandCard({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-100">
      <div className="mb-6 flex justify-center">
        <BrandMark size="lg" />
      </div>
      <Card className="p-6 shadow-xl sm:p-8">{children}</Card>
    </div>
  );
}
