import type { ReactNode } from 'react';

/** The content of a page, under its `PageHeader`. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div className="border-t border-line">
      <div className="max-w-3xl space-y-4 p-5">{children}</div>
    </div>
  );
}
