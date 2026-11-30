import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

const tones = {
  success: 'bg-success/12 text-success',
  neutral: 'bg-hover text-ink-2',
};

/**
 * The end of a flow, centred: a round icon, a title, what happened and what to do next (`action`,
 * left out when there is nothing to click).
 */
export function Outcome({
  icon: Icon,
  tone,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  tone: keyof typeof tones;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="text-center">
      <span className={`mx-auto grid size-12 place-items-center rounded-full ${tones[tone]}`}>
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-balance">{title}</h1>
      <div className="mt-2 space-y-3 text-sm text-ink-2">{children}</div>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
