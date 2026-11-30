import { z } from 'zod';

/** The part of browser storage (`localStorage`) the recent folders use. */
export interface RecentStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/** Whose recent folders: one user in one organization. */
export interface RecentOwner {
  userId: string;
  organizationId: string;
}

/** How many folders are remembered. */
const kept = 5;

const RecentIds = z.array(z.string());

/** Where this browser keeps the recent folders of `owner`. */
const recentKey = ({ organizationId, userId }: RecentOwner) =>
  `paperstack.recentFolders.${organizationId}.${userId}`;

/**
 * The folder ids `owner` last filed something into in this browser, newest first. Storage is
 * reached through `storage`, since even reaching it can fail (blocked site data); a failure, or
 * anything unreadable, reads as none.
 */
export function recentFolderIds(storage: () => RecentStorage, owner: RecentOwner): string[] {
  try {
    const parsed = RecentIds.safeParse(JSON.parse(storage().getItem(recentKey(owner)) ?? '[]'));
    return parsed.success ? parsed.data.slice(0, kept) : [];
  } catch {
    return [];
  }
}

/**
 * Remembers that `owner` filed something into the folder `folderId`: it goes first, once, and only
 * the last 5 are kept. A storage that fails changes nothing.
 */
export function rememberFolder(
  storage: () => RecentStorage,
  owner: RecentOwner,
  folderId: string,
): void {
  const ids = [folderId, ...recentFolderIds(storage, owner).filter((id) => id !== folderId)];
  try {
    storage().setItem(recentKey(owner), JSON.stringify(ids.slice(0, kept)));
  } catch {
    // Storage is blocked or full: the folder simply isn't remembered.
  }
}
