import { toneClasses } from '@paperstack/ui/lib/tones';
import type { VerifyNoticeView } from '@/verify-notice';
import { noticeIcon } from './notice-icon';

/**
 * What the verify notice says, in the avatar menu box and the Profile section: its icon and title
 * on one line, the message under it (`small` in the tight menu).
 */
export function NoticeBody({ view, small = false }: { view: VerifyNoticeView; small?: boolean }) {
  const Icon = noticeIcon[view.tone];
  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <Icon aria-hidden className={`size-4 ${toneClasses[view.tone].text}`} strokeWidth={1.75} />
        {view.title}
      </div>
      <p className={`mt-1 text-ink-2 ${small ? 'text-xs' : 'text-sm'}`}>{view.message}</p>
    </>
  );
}
