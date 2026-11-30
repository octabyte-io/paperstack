'use client';

import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { Pill } from '@paperstack/ui/components/pill';
import { BadgeCheck, CircleAlert } from 'lucide-react';
import type { SignedIn } from '@/signed-in';
import { NoticeAction } from './notice-action';
import { NoticeBody } from './notice-body';
import { useVerifyNotice } from './use-verify-notice';

/**
 * The Profile's Email address section: the user's address with a Verified or Not verified badge.
 * While it isn't verified, it says what the verify notice says and offers the same button, driven
 * by the same state as the strip and the avatar menu.
 */
export function EmailAddressSection({ user }: { user: SignedIn['user'] }) {
  const { view, send } = useVerifyNotice(user);
  return (
    <LabelledSection
      title="Email address"
      help="Where PaperStack sends your emails, such as password resets."
    >
      <div className="rounded-ctl border border-line bg-surface p-4">
        <div aria-live="polite">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <span className="min-w-0 font-medium break-all">{user.email}</span>
            {view ? (
              <Pill tone="warning">
                <CircleAlert aria-hidden className="size-3.5" strokeWidth={2} />
                Not verified
              </Pill>
            ) : (
              <Pill tone="success">
                <BadgeCheck aria-hidden className="size-3.5" strokeWidth={2} />
                Verified
              </Pill>
            )}
          </div>
          {view && (
            <div className="mt-3 border-t border-line pt-3">
              <NoticeBody view={view} />
            </div>
          )}
        </div>
        {view && (
          <div className="mt-3">
            <NoticeAction action={view.action} onSend={send} />
          </div>
        )}
      </div>
    </LabelledSection>
  );
}
