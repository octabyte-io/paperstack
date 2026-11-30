'use client';

import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { type ReactNode, useState } from 'react';
import { ShowMore } from '@/components/show-more';

/**
 * Which token of `tokens` has its details open in the floating panel: `open` opens one, `close`
 * closes the panel, `isOpen` tells the row to highlight, `opened` is the one shown and `shown` says
 * whether the panel is open (it keeps its last token while it slides away).
 */
export function useOpenToken<Token extends { id: string }>(tokens: readonly Token[]) {
  const [openId, setOpenId] = useState<string>();
  const [panelOpen, setPanelOpen] = useState(false);
  return {
    opened: tokens.find(({ id }) => id === openId),
    shown: panelOpen,
    isOpen: ({ id }: { id: string }) => panelOpen && id === openId,
    open: ({ id }: { id: string }) => {
      setOpenId(id);
      setPanelOpen(true);
    },
    close: () => {
      setPanelOpen(false);
    },
  };
}

/** The floating panel from the right holding `children`, the details of `token`, while `open`. */
export function TokenPanel({
  token,
  open,
  onClose,
  children,
}: {
  token: { name: string } | undefined;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <FloatingPanel
      open={open && token !== undefined}
      onClose={onClose}
      label={`Access token ${token?.name ?? ''}`}
      title="Access token"
      closeLabel="Close details"
    >
      {children}
    </FloatingPanel>
  );
}

/** "Show more" under a token list while it has more pages (`paged` as `usePagedList` gives it). */
export function MoreTokens({
  paged,
}: {
  paged: {
    list: { nextCursor: string | null };
    loading: boolean;
    moreFailed: boolean;
    whyMoreFailed: string | undefined;
    showMore: () => void;
  };
}) {
  if (paged.list.nextCursor === null) return null;
  return (
    <ShowMore
      loading={paged.loading}
      failed={paged.moreFailed}
      failedText={paged.whyMoreFailed ?? 'More tokens could not be loaded. Try again.'}
      onClick={paged.showMore}
    />
  );
}
