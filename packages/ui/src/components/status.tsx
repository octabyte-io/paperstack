import type { ComponentProps, ComponentType } from 'react';

/** Whether something works, or `unknown` when it can't be checked. */
export type Health = 'up' | 'down' | 'unknown';

const badge: Record<Health, { label: string; pill: string; dot: string }> = {
  up: { label: 'Up', pill: 'bg-success/12 text-success', dot: 'bg-success' },
  down: { label: 'Down', pill: 'bg-danger/12 text-danger', dot: 'bg-danger' },
  unknown: { label: 'Unknown', pill: 'bg-hover text-ink-2', dot: 'bg-ink-3' },
};

/** A pill saying Up, Down or Unknown. */
function StatusBadge({ status }: { status: Health }) {
  const { label, pill, dot } = badge[status];
  return (
    <span
      className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${pill}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

/** A row of a status list: icon, name, an optional detail (such as a version) and the badge. */
export function StatusRow({
  icon: Icon,
  name,
  status,
  detail,
  ...props
}: {
  /** An icon such as one from `lucide-react`. */
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  name: string;
  status: Health;
  detail?: string;
} & ComponentProps<'li'>) {
  return (
    <li
      className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-0"
      {...props}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-ctl bg-hover text-ink-2">
        <Icon className="size-4" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1 font-medium">{name}</span>
      {/*
        The badge comes first for screen readers ("Up, Version 1.2.3"). On phones the detail sits under
        the badge; from `sm` up it is drawn before it.
      */}
      <span className="flex flex-col items-end gap-1 sm:flex-row-reverse sm:items-center sm:gap-4">
        <span className="flex w-24 justify-end">
          <StatusBadge status={status} />
        </span>
        {detail && <span className="text-right font-mono text-xs text-ink-3">{detail}</span>}
      </span>
    </li>
  );
}

/** A bordered list of status rows. */
export function StatusList(props: ComponentProps<'ul'>) {
  return <ul className="overflow-hidden rounded-panel border border-line" {...props} />;
}
