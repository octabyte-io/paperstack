import { SidebarFolderTree } from '@/components/folders/sidebar-folder-tree';
import { loadFolders } from '@/folders-data';
import type { FolderLevel } from '@/levels';

/**
 * The sidebar's "Folders" section: its heading and the organization's whole folder tree, with
 * `openId` the folder the page shows, with `canManage` a "+" and ⋯ menus to make folders, and with
 * `canDelete` Delete in those menus, each only where the person's level allows it too (`topLevel`
 * at the top).
 * Nothing when the folders can't be loaded.
 */
export async function SidebarFolders({
  openId,
  canManage,
  canDelete,
  seesEverything,
  topLevel,
}: {
  openId?: string;
  canManage: boolean;
  canDelete: boolean;
  /** Whether the person sees everything (the Owner and Admins), so may move a folder to more people. */
  seesEverything: boolean;
  /** The person's level at the top, from `/me`. */
  topLevel: FolderLevel;
}) {
  const folders = await loadFolders();
  if (folders === undefined) return null;
  return (
    <SidebarFolderTree
      folders={folders}
      openId={openId}
      canManage={canManage}
      canDelete={canDelete}
      seesEverything={seesEverything}
      topLevel={topLevel}
    />
  );
}
