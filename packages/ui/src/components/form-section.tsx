import type { ReactNode } from 'react';

/** A labelled group of form fields, with a small capitals heading. */
export function FormSection({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="text-xs font-semibold tracking-wide text-ink-3 uppercase">{legend}</legend>
      <div className="mt-3 space-y-4">{children}</div>
    </fieldset>
  );
}
