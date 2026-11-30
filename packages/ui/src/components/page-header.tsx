import type { ReactNode } from 'react';

/** The heading at the top of a content card: where the page sits, its title, a line under it and actions. */
export function PageHeader({
  trail,
  title,
  titleTag,
  titleMenu,
  description,
  actions,
}: {
  /** Where the page sits, shown above the title: the places above it, outermost first. */
  trail?: ReactNode;
  title: string;
  /**
   * Right after the title, such as a tag naming a state. With it a long title wraps instead of
   * being cut short, so the tag always stays in view beside it.
   */
  titleTag?: ReactNode;
  /** Beside the title, such as a ⋯ menu for what the page shows. */
  titleMenu?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-4 pb-3">
      <div className="min-w-0">
        {trail && <div className="mb-0.5 text-label text-ink-3">{trail}</div>}
        <div className={`flex min-w-0 items-center gap-1 ${titleTag ? 'flex-wrap gap-x-2' : ''}`}>
          <h1
            className={`text-xl font-semibold tracking-tight ${titleTag ? 'min-w-0 wrap-anywhere' : 'truncate'}`}
          >
            {title}
          </h1>
          {titleTag}
          {titleMenu}
        </div>
        {description && <p className="mt-0.5 text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
