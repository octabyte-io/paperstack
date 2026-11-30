'use client';

import { Button } from '@paperstack/ui/components/button';
import { FrameStrip } from '@paperstack/ui/components/frame-strip';
import type { SignedIn } from '@/signed-in';
import { NoticeAction } from './notice-action';
import { noticeIcon } from './notice-icon';
import { useVerifyNotice } from './use-verify-notice';

/**
 * The verify notice's strip under the top bar, while the signed-in user's email isn't verified
 * and they haven't put it off with "Remind me later" (3 days, in this browser).
 */
export function VerifyStrip({ user }: { user: SignedIn['user'] }) {
  const { view, send, remind } = useVerifyNotice(user);
  if (!view?.strip) return null;
  return (
    <FrameStrip
      icon={noticeIcon[view.tone]}
      tone={view.tone}
      title={view.title}
      message={view.message}
      actions={
        <>
          <NoticeAction action={view.action} onSend={send} />
          <Button
            size="sm"
            variant="ghost"
            title="Hide this for 3 days in this browser"
            onClick={remind}
          >
            Remind me later
          </Button>
        </>
      }
    />
  );
}
