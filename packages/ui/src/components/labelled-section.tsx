import type { ReactNode } from 'react';

/**
 * One section of a long page of stacked sections (such as Profile): its heading and a short help
 * line on the left, its content on the right; on narrow screens the two stack.
 */
export function LabelledSection({
  title,
  help,
  children,
}: {
  title: string;
  help: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="grid gap-4 border-t border-line px-4 py-6 sm:px-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8"
    >
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-ink-3">{help}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
