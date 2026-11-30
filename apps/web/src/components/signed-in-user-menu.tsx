'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { Toast } from '@paperstack/ui/components/toast';
import { UserMenu } from '@paperstack/ui/components/user-menu';
import { useCallback, useState } from 'react';
import { userGuideStart } from '@/guide-link';
import { createApiClient } from '@/lib/api/client';
import type { SignedIn } from '@/signed-in';
import { signOut } from '@/sign-out';
import { AboutPanel } from './about/about-panel';
import { useAskFirst } from './use-ask-first';
import { useLeaving } from './uploads/upload-provider';
import { ChangePasswordForm } from './change-password/change-password-form';
import { useVerifyNotice } from './verify-email/use-verify-notice';
import { VerifyMenuBox } from './verify-email/verify-menu-box';

/**
 * The signed-in user's menu in the top bar: who they are, their Profile, Change password, the User
 * guide and the API docs (each in a new tab), About PaperStack, the theme and Sign out. Change
 * password and About PaperStack open on the floating panel from the right (one at a time); a
 * password change closes its form with a toast. While their email isn't verified, the avatar carries a dot and
 * the menu opens with the verify box. While uploads run, Sign out first asks whether to stop them.
 */
export function SignedInUserMenu({
  signedIn: { user, membership, organization },
}: {
  signedIn: SignedIn;
}) {
  const role = membership.role.charAt(0).toUpperCase() + membership.role.slice(1);
  const { view, send } = useVerifyNotice(user);
  // The floating panel open from the menu, if any: one at a time.
  const [panel, setPanel] = useState<'change-password' | 'about' | undefined>();
  const closePanel = () => {
    setPanel(undefined);
  };
  // Counts openings, so the form starts empty each time.
  const [opened, setOpened] = useState(0);
  // Counts changes, so each one shows a fresh toast.
  const [changed, setChanged] = useState(0);
  const closeToast = useCallback(() => {
    setChanged(0);
  }, []);
  const leaving = useLeaving();
  // What Sign out asks while uploads run: kept as asked, even if they end while the dialog is open.
  const askFirst = useAskFirst();
  const signOutNow = () =>
    void signOut({
      endSession: () => createApiClient().DELETE('/api/v1/session'),
      go: (address) => {
        window.location.assign(address);
      },
    });
  return (
    <>
      <UserMenu
        name={user.name}
        email={user.email}
        detail={`${role} · ${organization.name}`}
        profileHref="/profile"
        userGuideHref={userGuideStart}
        apiDocsHref="/api/docs"
        attention={view?.dot ? 'Verify your email address' : undefined}
        notice={view?.menuBox && <VerifyMenuBox view={view} onSend={send} />}
        onChangePassword={() => {
          setPanel('change-password');
          setOpened((count) => count + 1);
        }}
        onAbout={() => {
          setPanel('about');
        }}
        onSignOut={() => {
          askFirst.ask(leaving?.question, () => {
            leaving?.stop();
            signOutNow();
          });
        }}
      />
      <ConfirmDialog {...askFirst.dialog} confirmLabel="Sign out" cancelLabel="Stay" />
      <FloatingPanel
        open={panel === 'change-password'}
        onClose={closePanel}
        label="Change password"
        title="Change password"
        closeLabel="Close change password"
      >
        <ChangePasswordForm
          key={opened}
          email={user.email}
          onCancel={closePanel}
          onChanged={() => {
            closePanel();
            setChanged((count) => count + 1);
          }}
        />
      </FloatingPanel>
      <AboutPanel open={panel === 'about'} onClose={closePanel} />
      {changed > 0 && (
        <Toast key={changed} onClose={closeToast}>
          Password changed. Other devices were signed out.
        </Toast>
      )}
    </>
  );
}
