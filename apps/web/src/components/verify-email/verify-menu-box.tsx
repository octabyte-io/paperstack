'use client';

import { toneClasses } from '@paperstack/ui/lib/tones';
import type { VerifyNoticeView } from '@/verify-notice';
import { NoticeAction } from './notice-action';
import { NoticeBody } from './notice-body';

/** The verify notice's box at the top of the avatar menu: what it says and its one button. */
export function VerifyMenuBox({ view, onSend }: { view: VerifyNoticeView; onSend: () => void }) {
  return (
    <div className={`m-1 mb-2 rounded-ctl border p-3 ${toneClasses[view.tone].box}`}>
      <div role="status">
        <NoticeBody view={view} small />
      </div>
      <div className="mt-2.5">
        <NoticeAction action={view.action} onSend={onSend} />
      </div>
    </div>
  );
}
