import type { components } from '@/lib/api/schema.gen';

/** One folder as `GET /api/v1/folders` lists it, flat, with its parent's id (`null` at the top). */
export type Folder = components['schemas']['Folder'];

/** A folder in the tree, with the folder it sits in and its own subfolders in order. */
export interface FolderNode {
  folder: Folder;
  parent: FolderNode | undefined;
  children: FolderNode[];
}

/** The organization's folders as a tree: the top folders in order, and any folder by id. */
export interface FolderTree {
  top: FolderNode[];
  find: (id: string) => FolderNode | undefined;
}

// A to Z ignoring capitals and accents, with numbers in number order ("Invoices 2" before "Invoices 10").
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const sortNodes = (nodes: FolderNode[]) =>
  nodes.sort(
    (a, b) => byName.compare(a.folder.name, b.folder.name) || (a.folder.id < b.folder.id ? -1 : 1),
  );

/**
 * Builds the tree from the flat folder list, every level sorted by name. A folder whose parent is
 * missing from the list sits at the top, so it can still be reached.
 */
export function folderTree(folders: readonly Folder[]): FolderTree {
  const nodes = new Map<string, FolderNode>(
    folders.map((folder) => [folder.id, { folder, parent: undefined, children: [] }]),
  );
  const top: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.folder.parentId === null ? undefined : nodes.get(node.folder.parentId);
    node.parent = parent;
    (parent?.children ?? top).push(node);
  }
  for (const node of nodes.values()) sortNodes(node.children);
  return { top: sortNodes(top), find: (id) => nodes.get(id) };
}

/** The address of the page showing what is in folder `id`. */
export function folderAddress(id: string): string {
  return `/folders/${id}`;
}

/** One step of the trail above a folder's title: a place higher up, and where it links. */
export interface TrailStep {
  label: string;
  href: string;
  /** Whether the step is a limited folder. */
  limited?: boolean;
}

/**
 * The trail above the open folder's title, outermost first: Documents (the top), then each folder
 * above the open one. Empty at the top itself, which has nothing above it.
 */
export function trailOf(open: FolderNode | undefined): TrailStep[] {
  if (!open) return [];
  const steps: TrailStep[] = [];
  for (let node = open.parent; node; node = node.parent)
    steps.unshift({
      label: node.folder.name,
      href: folderAddress(node.folder.id),
      limited: node.folder.limited,
    });
  return [{ label: 'Documents', href: '/' }, ...steps];
}

/** The trail as phones show it: one "‹ <parent>" link back up, or none at the top. */
export function backStep(trail: readonly TrailStep[]): TrailStep | undefined {
  return trail.at(-1);
}

/** `count` with the word for one or many of it: "1 folder", "2 folders". */
export const counted = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

/**
 * The line under the title saying what the open place holds: "2 folders · 2 documents", plus
 * "· uploads land in Invoices" when `uploadsLandIn` names where an upload would go.
 */
export function contentsLine(folders: number, documents: number, uploadsLandIn?: string): string {
  const parts = [
    ...(folders > 0 ? [counted(folders, 'folder', 'folders')] : []),
    ...(documents > 0 ? [counted(documents, 'document', 'documents')] : []),
  ];
  const holds = parts.length === 0 ? 'Nothing here yet' : parts.join(' · ');
  return uploadsLandIn === undefined ? holds : `${holds} · uploads land in ${uploadsLandIn}`;
}

/** The name of the place on show: the open folder's, or Documents at the top. */
export function placeName(open: FolderNode | undefined): string {
  return open?.folder.name ?? 'Documents';
}

/**
 * Whether `pathname` is the Documents page: the top, or any folder's own page (`null`, as Next.js
 * may give it, is neither).
 */
export function isDocumentsPage(pathname: string | null): boolean {
  return pathname === '/' || pathname?.startsWith(folderAddress('')) === true;
}

/**
 * Where a document sits, as one line: "Documents" for no `folder`, else "Documents › Clients ›
 * Acme Corp", each folder above it from `tree`. A folder `tree` doesn't have (made since) shows
 * as "Documents › <its name>".
 */
export function folderPath(tree: FolderTree, folder: { id: string; name: string } | null): string {
  if (!folder) return placeName(undefined);
  const node = tree.find(folder.id);
  const above = node ? trailOf(node).map(({ label }) => label) : [placeName(undefined)];
  return [...above, node?.folder.name ?? folder.name].join(' › ');
}
