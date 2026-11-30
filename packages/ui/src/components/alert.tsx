import { CircleAlert, CircleCheck, Clock, Info, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { type Tone, toneClasses } from '@paperstack/ui/lib/tones';

/** Each tone's colours and icon; a plain note stays grey here rather than blue. */
const tones = {
  danger: { ...toneClasses.danger, Icon: CircleAlert },
  warning: { ...toneClasses.warning, Icon: Clock },
  success: { ...toneClasses.success, Icon: CircleCheck },
  info: { box: 'border-line bg-surface-2', text: 'text-ink-2', Icon: Info },
} satisfies Record<Tone, { box: string; text: string; Icon: LucideIcon }>;

/** How a message box reads: something went wrong (red), wait (amber), done (green) or a plain note. */
export type AlertTone = Tone;

/**
 * A message box: a title and an optional line under it. Screen readers announce problems and
 * warnings at once (`role="alert"`) and the other tones politely (`role="status"`).
 */
export function Alert({
  tone = 'danger',
  title,
  children,
}: {
  tone?: AlertTone;
  title: string;
  children?: ReactNode;
}) {
  const { box, text, Icon } = tones[tone];
  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      className={`flex items-start gap-3 rounded-ctl border p-3 text-sm ${box}`}
    >
      <Icon className={`mt-0.5 size-4 shrink-0 ${text}`} strokeWidth={1.75} />
      <div>
        <div className="font-medium">{title}</div>
        {children !== undefined && <div className="mt-0.5 text-ink-2">{children}</div>}
      </div>
    </div>
  );
}
