import type { Document, DocumentPage } from './document-list';
import { withoutDocument, withRestored } from './document-trash';
import { canPick, type Place, pickerRows, placeKey } from './folder-picker';
import type { FolderTree } from './folder-tree';
import { folderNameProblem } from './folder-outcome';
import { type FolderLevel, reaches } from './levels';

/** What choosing an option of the document folder picker does. */
export type DocumentPick = { move: Place } | { create: { name: string; parentId: Place } };

/** One option of the document folder picker. */
export interface DocumentPickerOption {
  /** Names the option among the others. */
  key: string;
  label: string;
  icon: 'top' | 'folder' | 'new';
  /** How far in it is drawn: 0 for "No folder", 1 for a top folder, and so on. */
  depth: number;
  /** Where it sits ("Documents › Clients"), shown while searching. */
  trail?: string;
  /** "Current" for the place the document sits now, or why it can't be chosen. */
  note?: string;
  /** Whether it is greyed out: the person's level there is below Upload. */
  muted?: boolean;
  /** Whether it is a limited folder, marked with the people icon. */
  limited?: boolean;
  /** What choosing it does; nothing for the place the document sits now. */
  pick: DocumentPick | undefined;
  /** The name of the section it starts ("Recent", "All folders"). */
  heading?: string;
}

/** How many recent folders the picker shows. */
const recentShown = 3;

/**
 * The Recent section: the folders of `recent` (newest first) the list still holds, but not
 * `current` nor those whose level is below Upload, at most 3, each named as it is now with the
 * folders it sits in ("Clients › Acme").
 */
function recentOptions(tree: FolderTree, recent: readonly string[], current: Place) {
  return recent
    .filter((id) => id !== current)
    .flatMap((id) => tree.find(id) ?? [])
    .filter((node) => reaches(node.folder.level, 'upload'))
    .slice(0, recentShown)
    .map((node, index): DocumentPickerOption => {
      const above: string[] = [];
      for (let up = node.parent; up; up = up.parent) above.unshift(up.folder.name);
      return {
        key: `recent-${node.folder.id}`,
        label: node.folder.name,
        icon: 'folder',
        depth: 0,
        ...(node.folder.limited && { limited: true }),
        ...(above.length > 0 && { trail: above.join(' › ') }),
        pick: { move: node.folder.id },
        ...(index === 0 && { heading: 'Recent' }),
      };
    });
}

/** Every folder id of `tree`, so the whole tree shows open. */
const everyFolderId = (tree: FolderTree): Set<string> => {
  const ids = new Set<string>();
  const walk = (nodes: FolderTree['top']) => {
    for (const node of nodes) {
      ids.add(node.folder.id);
      walk(node.children);
    }
  };
  walk(tree.top);
  return ids;
};

/**
 * The options of the folder picker in a document's details panel, for a document sitting in
 * `current`: the Recent section (from `recent`, the folder ids last filed into, newest first;
 * hidden while searching and when it has none to show), "No folder", then every folder indented
 * as a tree, each level A to Z, the current place marked "Current" and not choosable, and every
 * place where the person's level is below Upload (`topLevel` at the top) greyed out and not
 * choosable. While searching, only the folders whose name holds what was typed, each with its
 * trail; when none is named exactly so (ignoring capitals) and the name is one a folder can have,
 * it offers New folder "…" at the top, and inside the current folder, each only where the level
 * allows making folders (Edit).
 */
export function documentPickerOptions(
  tree: FolderTree,
  {
    current,
    query,
    recent = [],
    topLevel,
  }: { current: Place; query: string; recent?: readonly string[]; topLevel: FolderLevel },
): DocumentPickerOption[] {
  const rows = pickerRows(tree, {
    topLabel: 'No folder',
    current,
    open: everyFolderId(tree),
    query,
    needs: { level: 'upload', top: topLevel },
  });
  const options = rows.map((row): DocumentPickerOption => ({
    key: placeKey(row.id),
    label: row.name,
    icon: row.id === null ? 'top' : 'folder',
    depth: row.depth,
    ...(row.trail !== undefined && { trail: row.trail }),
    ...(row.note !== undefined && { note: row.note }),
    ...(row.limited && { limited: true }),
    ...(row.blocked && { muted: true }),
    pick: canPick(row) ? { move: row.id } : undefined,
  }));
  const name = query.trim();
  const named = rows.some((row) => row.name.toLowerCase() === name.toLowerCase());
  if (name === '') {
    const recentFirst = recentOptions(tree, recent, current);
    const [top, ...rest] = options;
    if (recentFirst.length === 0 || !top) return options;
    return [...recentFirst, { ...top, heading: 'All folders' }, ...rest];
  }
  if (named || folderNameProblem(name) !== undefined) return options;
  const inside = current === null ? undefined : tree.find(current)?.folder;
  const create = (parentId: Place, where: string): DocumentPickerOption => ({
    key: `new-${placeKey(parentId)}`,
    label: `New folder “${name}” ${where}`,
    icon: 'new',
    depth: 0,
    pick: { create: { name, parentId } },
  });
  return [
    ...options,
    ...(reaches(topLevel, 'edit') ? [create(null, 'at the top')] : []),
    ...(inside && reaches(inside.level, 'edit') ? [create(inside.id, `in ${inside.name}`)] : []),
  ];
}

/**
 * The Folder field of a document's details panel, for a document sitting in `folder`: the names on
 * the way down to its folder, outermost first ("Clients", "Acme Corp", "Contracts"; empty at the
 * top), and whether clicking it opens the picker (only for someone who may move the document:
 * `documents.edit` and Delete in its folder). A folder the list doesn't know yet shows by the
 * name the document carries.
 */
export function folderField(
  tree: FolderTree,
  folder: Document['folder'],
  canMove: boolean,
): { trail: string[]; opens: boolean } {
  const trail: string[] = [];
  for (let node = folder && tree.find(folder.id); node; node = node.parent)
    trail.unshift(node.folder.name);
  return { trail: trail.length === 0 && folder ? [folder.name] : trail, opens: canMove };
}

/**
 * The list of the place `here` (a folder's id, or `null` for the top) after `document` moved: it
 * leaves at once when it went elsewhere, and returns to its place among the rows, newest upload
 * first, when it came (back) here.
 */
export function withPlaced(shown: DocumentPage, document: Document, here: Place): DocumentPage {
  return (document.folder?.id ?? null) === here
    ? withRestored(shown, document)
    : withoutDocument(shown, document.id);
}
