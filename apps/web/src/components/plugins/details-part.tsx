import type { ReactNode } from 'react';

/** A titled part of a plugin's details, such as "Scopes asked for". */
export function DetailsPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-5">
      <h3 className="mb-1.5 text-xs font-medium text-ink-3">{title}</h3>
      {children}
    </section>
  );
}
