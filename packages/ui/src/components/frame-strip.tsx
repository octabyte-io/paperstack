import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { type Tone, toneClasses } from '@paperstack/ui/lib/tones';

/**
 * A slim glass strip in the app frame, right under the top bar (pass it as `AppShell`'s `strip`):
 * a round icon, a bold `title`, a `message` and `actions` at the end. On phones the icon goes and
 * the words wrap to at most two smaller lines, with the actions under them; screen readers still
 * read them whole. Screen readers announce it, and each change to it, politely.
 */
export function FrameStrip({
  icon: Icon,
  tone = 'info',
  title,
  message,
  actions,
}: {
  icon: LucideIcon;
  tone?: Tone;
  title: string;
  message: string;
  actions: ReactNode;
}) {
  return (
    <div className="px-3 pt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel border glass px-3 py-2 text-sm text-ink sm:flex-nowrap">
        <span
          aria-hidden
          className={`grid size-7 shrink-0 place-items-center rounded-full border max-sm:hidden ${toneClasses[tone].box} ${toneClasses[tone].text}`}
        >
          <Icon className="size-3.5" strokeWidth={2} />
        </span>
        <p
          role="status"
          className="min-w-0 flex-1 basis-full max-sm:line-clamp-2 max-sm:text-xs sm:basis-auto"
        >
          <span className="font-medium">{title}.</span>{' '}
          <span className="text-ink-2">{message}</span>
        </p>
        <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>
      </div>
    </div>
  );
}
