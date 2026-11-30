'use client';

import { useCallback, useState } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { SignedInBrowser, SignedInBrowserPage } from '@/profile-page-data';
import { afterSignOutAnswer, type SignOutTarget, type SignOutToast } from '@/sign-out-browsers';

/**
 * Asks the api to sign `target` out; its answer's status and problem body, or no status when it
 * couldn't be reached.
 */
async function askToSignOut(
  target: SignOutTarget<SignedInBrowser>,
): Promise<{ status?: number; body?: unknown }> {
  const client = createApiClient();
  try {
    const { response, error } =
      target.kind === 'one'
        ? await client.DELETE('/api/v1/sessions/{id}', {
            params: { path: { id: target.browser.id } },
          })
        : await client.DELETE('/api/v1/sessions');
    return { status: response.status, body: error };
  } catch {
    return {};
  }
}

/**
 * Signing other browsers out from the Profile: `ask` opens the confirm pop-up for a target,
 * `confirm` signs it out and updates the list (or reloads it when it was already gone) with a
 * toast, `cancel` backs out.
 */
export function useSignOutBrowsers({
  list,
  setList,
  reload,
}: {
  list: SignedInBrowserPage;
  setList: (list: SignedInBrowserPage) => void;
  reload: () => void;
}) {
  // The target outlives `open` so the pop-up keeps its question while it fades out.
  const [asking, setAsking] = useState<SignOutTarget<SignedInBrowser>>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<SignOutToast & { key: number }>();
  const closeToast = useCallback(() => {
    setToast(undefined);
  }, []);

  const confirm = () => {
    if (!asking || busy) return;
    setBusy(true);
    void askToSignOut(asking).then(({ status, body }) => {
      const next = afterSignOutAnswer(list, asking, status, body);
      if (next.kind === 'done') setList(next.list);
      if (next.kind === 'reload') reload();
      else setToast({ ...next.toast, key: Date.now() });
      setBusy(false);
      setOpen(false);
    });
  };
  const ask = (target: SignOutTarget<SignedInBrowser>) => {
    setAsking(target);
    setOpen(true);
  };
  const cancel = () => {
    setOpen(false);
  };
  return { asking, open, busy, ask, confirm, cancel, toast, closeToast };
}
