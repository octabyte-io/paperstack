'use client';

import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { recentFolderIds, rememberFolder, type RecentOwner } from '@/recent-folders';

const RecentOwnerContext = createContext<RecentOwner | undefined>(undefined);

const browserStorage = () => window.localStorage;

/**
 * Whose recent folders the pages inside read and add to: the signed-in user in their
 * organization. Without an `owner` (nobody signed in) nothing is read or remembered.
 */
export function RecentFoldersProvider({
  owner,
  children,
}: {
  owner: RecentOwner | undefined;
  children: ReactNode;
}) {
  const { userId, organizationId } = owner ?? {};
  const value = useMemo(
    () =>
      userId === undefined || organizationId === undefined ? undefined : { userId, organizationId },
    [userId, organizationId],
  );
  return <RecentOwnerContext value={value}>{children}</RecentOwnerContext>;
}

/**
 * The signed-in user's recent folders in this browser: `ids()` reads them afresh, newest first;
 * `remember(folderId)` notes that something was just filed into that folder (moved in with the
 * picker, uploaded into, or a folder moved into it).
 */
export function useRecentFolders(): {
  ids: () => string[];
  remember: (folderId: string) => void;
} {
  const owner = useContext(RecentOwnerContext);
  return useMemo(
    () => ({
      ids: () => (owner ? recentFolderIds(browserStorage, owner) : []),
      remember: (folderId: string) => {
        if (owner) rememberFolder(browserStorage, owner, folderId);
      },
    }),
    [owner],
  );
}
