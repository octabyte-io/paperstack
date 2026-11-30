import { type Folder, type FolderNode, type FolderTree, trailOf } from './folder-tree';
import { type FolderLevel, reaches } from './levels';

/** A place to pick: one of the organization's folders by id, or `null` for the top (no folder). */
export type Place = string | null;

/** The key a place goes by in a list or an address: the folder's id, or `top` for the top. */
export const placeKey = (place: Place): string => place ?? 'top';

/** The place a {@link placeKey} names. */
export const placeOfKey = (key: string): Place => (key === 'top' ? null : key);

/** One row of a folder picker. */
export interface PickerRow {
  /** The place it picks. */
  id: Place;
  name: string;
  /** How far in it is drawn: 0 for the top's row, 1 for a top folder, and so on. */
  depth: number;
  hasChildren: boolean;
  /** Whether its subfolders show below it. */
  open: boolean;
  /** Where it sits ("Documents › Clients"), shown while searching. */
  trail?: string;
  /**
   * A short note at the row's end: "Current" for where the thing sits now, or why it can't be
   * picked.
   */
  note?: string;
  /** Whether it can't be picked: the folder being moved, inside it, or below the level needed. */
  blocked: boolean;
  /** Whether it is a limited folder, marked with the people icon. */
  limited: boolean;
}

/** What a picker shows. */
export interface PickerView {
  /** The top's row ("Documents (no folder)"). */
  topLabel: string;
  /** Where the thing being moved sits now. */
  current: Place;
  /** The folder being moved, if a folder is: it and everything inside it can't be picked. */
  moving?: string | undefined;
  /** The folders whose subfolders show. */
  open: ReadonlySet<string>;
  /** What was typed in the search box. */
  query: string;
  /**
   * The level the move needs where it lands (Upload for a document, Edit for a folder), and the
   * person's level at the top: a place below it is greyed out and can't be picked.
   */
  needs?: { level: FolderLevel; top: FolderLevel } | undefined;
}

/** The note on a place the person's level doesn't let the move land in. */
const levelTooLowNote = 'Your level is too low';

/** Why `node` can't take the folder `moving`: it is that folder, or inside it. */
function blockedReason(node: FolderNode, moving: string): string | undefined {
  if (node.folder.id === moving) return 'The folder itself';
  for (let above = node.parent; above; above = above.parent)
    if (above.folder.id === moving) return 'Inside this folder';
  return undefined;
}

/** `text` in lower case without accents, for matching what was typed. */
const folded = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Every folder of `nodes` and below, in tree order. */
const everyNode = (nodes: readonly FolderNode[]): FolderNode[] =>
  nodes.flatMap((node) => [node, ...everyNode(node.children)]);

/**
 * The rows a folder picker shows: the top's row, then the folders as a tree, each level A to Z,
 * going inside only the open branches. While searching, only the folders whose name holds what was
 * typed (ignoring capitals and accents), in tree order, each with its trail. The place the thing
 * sits now is marked "Current"; when a folder is moving, it and every folder inside it are
 * blocked, noting why; so is every other place whose level is below what the move `needs`.
 */
export function pickerRows(tree: FolderTree, view: PickerView): PickerRow[] {
  const row = (id: Place, name: string, depth: number, node?: FolderNode): PickerRow => {
    const moved = node && view.moving !== undefined ? blockedReason(node, view.moving) : undefined;
    const { needs } = view;
    const tooLow =
      needs !== undefined &&
      id !== view.current &&
      !reaches(node?.folder.level ?? needs.top, needs.level);
    const reason = moved ?? (tooLow ? levelTooLowNote : undefined);
    const note = reason ?? (id === view.current ? 'Current' : undefined);
    return {
      id,
      name,
      depth,
      hasChildren: (node?.children.length ?? 0) > 0,
      open: node !== undefined && view.open.has(node.folder.id),
      ...(note !== undefined && { note }),
      blocked: reason !== undefined,
      limited: node?.folder.limited ?? false,
    };
  };
  const branch = (nodes: readonly FolderNode[], depth: number): PickerRow[] =>
    nodes.flatMap((node) => {
      const own = row(node.folder.id, node.folder.name, depth, node);
      return own.open ? [own, ...branch(node.children, depth + 1)] : [own];
    });
  const query = folded(view.query.trim());
  if (query !== '')
    return everyNode(tree.top)
      .filter((node) => folded(node.folder.name).includes(query))
      .map((node) => ({
        ...row(node.folder.id, node.folder.name, 0, node),
        open: false,
        trail: trailOf(node)
          .map((step) => step.label)
          .join(' › '),
      }));
  return [row(null, view.topLabel, 0), ...branch(tree.top, 1)];
}

/** Whether `row` can be picked: it isn't where the thing sits now, nor blocked. */
export const canPick = (row: PickerRow): boolean => !row.blocked && row.note !== 'Current';

/** What an arrow key does in a picker: pick another row, or open or close a branch. */
type PickerStep = { select: Place } | { open: [id: string, open: boolean] };

/**
 * What `key` does with `selected` picked among `rows`: ↓ and ↑ pick the next and previous row
 * (the first when the picked one isn't shown); → opens a closed branch, or goes to the first
 * folder inside an open one; ← closes an open branch, or goes up to the folder it sits in.
 * Nothing for any other key, or with nowhere to go.
 */
export function pickerKey(
  rows: readonly PickerRow[],
  selected: Place,
  key: string,
): PickerStep | undefined {
  const at = rows.findIndex((row) => row.id === selected);
  const row = rows[at];
  const select = (index: number): PickerStep | undefined => {
    const next = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    return next && { select: next.id };
  };
  if (!row) return key === 'ArrowDown' || key === 'ArrowUp' ? select(0) : undefined;
  switch (key) {
    case 'ArrowDown':
      return select(at + 1);
    case 'ArrowUp':
      return select(at - 1);
    case 'ArrowRight':
      if (row.id === null || !row.hasChildren) return undefined;
      return row.open ? select(at + 1) : { open: [row.id, true] };
    case 'ArrowLeft': {
      if (row.id === null) return undefined;
      if (row.open) return { open: [row.id, false] };
      const parent = rows.findLastIndex((above, index) => index < at && above.depth < row.depth);
      return parent === -1 ? undefined : select(parent);
    }
    default:
      return undefined;
  }
}

/**
 * The branches open when a picker or tree opens on `current`: those already open (`alreadyOpen`),
 * plus the current place and every folder above it, so the current place and what sits in it show.
 */
export function startOpen(
  tree: FolderTree,
  current: Place,
  alreadyOpen: ReadonlySet<string> = new Set(),
): Set<string> {
  const ids = new Set(alreadyOpen);
  for (let node = current === null ? undefined : tree.find(current); node; node = node.parent)
    ids.add(node.folder.id);
  return ids;
}

/** The toast's line after a move: "Moved Acme Corp to Clients", or "… to Documents" for the top. */
export function movedLine(name: string, to: Pick<Folder, 'name'> | undefined): string {
  return `Moved ${name} to ${to?.name ?? 'Documents'}`;
}
