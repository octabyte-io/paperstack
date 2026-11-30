import {
  Archive,
  Ban,
  CircleAlert,
  CircleCheck,
  Clock,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react';
import type { Export } from '@/export-view';

/** Each state's icon and colour. */
const looks: Record<Export['state'], { Icon: LucideIcon; tone: string }> = {
  running: { Icon: LoaderCircle, tone: 'animate-spin text-accent motion-reduce:animate-none' },
  waiting: { Icon: Clock, tone: 'text-ink-2' },
  ready: { Icon: CircleCheck, tone: 'text-success' },
  failed: { Icon: CircleAlert, tone: 'text-danger' },
  cancelled: { Icon: Ban, tone: 'text-ink-3' },
  expired: { Icon: Archive, tone: 'text-ink-3' },
};

/**
 * The round icon for an export's state: a spinner while built, a clock while waiting, a tick once
 * ready, a warning when failed, a stop sign when cancelled and an archive once expired.
 */
export function ExportStateIcon({ state }: { state: Export['state'] }) {
  const { Icon, tone } = looks[state];
  return <Icon aria-hidden className={`size-5 shrink-0 ${tone}`} strokeWidth={1.75} />;
}
