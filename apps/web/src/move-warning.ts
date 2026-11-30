import type { Place } from './folder-picker';
import type { FolderNode, FolderTree } from './folder-tree';

/** What is moving: a document sitting in a place, or a folder. */
export type Moving = { documentIn: Place } | { folder: string };

/** The warning to ask about before a move: the question as the dialog's title, and what changes. */
export interface MoveWarning {
  question: string;
  line: string;
}

/** The closest limited folder at `place` or above it; none at the top or under none. */
function limitedAtOrAbove(tree: FolderTree, place: Place): FolderNode | undefined {
  for (let node = place === null ? undefined : tree.find(place); node; node = node.parent)
    if (node.folder.limited) return node;
  return undefined;
}

/** Whether `above` is `node` or a folder it sits in. */
function holds(above: FolderNode, node: FolderNode): boolean {
  for (let at: FolderNode | undefined = node; at; at = at.parent) if (at === above) return true;
  return false;
}

/**
 * How who sees something changes: not at all, fewer people, more people, or a switch from one
 * limited folder to an unrelated one, whose people the folder list doesn't tell apart.
 */
type Change = 'same' | 'narrows' | 'widens' | 'switches';

/**
 * How who sees something changes when the closest limited folder governing it goes from `before`
 * to `after` (none: everyone): each limited layer only narrows, so landing deeper inside the same
 * limited folder, or in one where there was none, means fewer people, and landing above it, or
 * under none, means more.
 */
function change(before: FolderNode | undefined, after: FolderNode | undefined): Change {
  if (before === after) return 'same';
  if (!after) return 'widens';
  if (!before || holds(before, after)) return 'narrows';
  return holds(after, before) ? 'widens' : 'switches';
}

/**
 * The warning to show after picking where `name` goes, worked out from the folder list's limited
 * flags (see the ADR on folder access being decided in one place) by comparing the closest limited
 * folder above it before and after: "Only the people with access to HR will see this." when fewer
 * people will see it, and for everyone when it goes from one limited folder to an unrelated one
 * (true whether that means fewer or more; the api refuses a Member's widening move with its own
 * words); when more will, a warning for someone who `seesEverything` (the Owner and Admins), and
 * none for anyone else, whom the api refuses. A document, and a folder that isn't limited, takes
 * the access of where it lands; a limited folder keeps its own list, trimmed to the new place's
 * people, so it never gets more people. Nothing when who sees it doesn't change.
 */
export function moveWarning(
  tree: FolderTree,
  {
    name,
    moving,
    to,
    seesEverything,
  }: { name: string; moving: Moving; to: Place; seesEverything: boolean },
): MoveWarning | undefined {
  const after = limitedAtOrAbove(tree, to);
  const folder = 'folder' in moving ? tree.find(moving.folder) : undefined;
  let changed: Change;
  if (folder?.folder.limited) {
    // It keeps its own list, trimmed to the new place's people: landing above where it was, or at
    // the top, keeps the same people.
    changed = change(limitedAtOrAbove(tree, folder.folder.parentId), after);
    if (changed === 'widens') changed = 'same';
  } else {
    changed = change(
      limitedAtOrAbove(tree, 'folder' in moving ? moving.folder : moving.documentIn),
      after,
    );
  }
  const question = `Move “${name}” to ${to === null ? 'Documents' : (tree.find(to)?.folder.name ?? '')}?`;
  if ((changed === 'narrows' || changed === 'switches') && after)
    return { question, line: `Only the people with access to ${after.folder.name} will see this.` };
  if (changed === 'widens' && seesEverything) {
    const who = after
      ? `everyone who can see ${after.folder.name}`
      : 'everyone in the organization';
    return { question, line: `More people will see this: ${who}.` };
  }
  return undefined;
}
