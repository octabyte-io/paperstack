// What a drag onto the Documents page carries, in plain TypeScript the drop area's hook feeds with
// the browser's drag data.

/**
 * Whether a drag carries files, from its `types` (they hold "Files" then): only such a drag lights
 * the drop area up, not plain text or a link. Safari hides the items until the drop, so the count
 * and the kinds of files are not known before then.
 */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files');
}

/** The parts of one dropped item (a browser `DataTransferItem`) the drop reads. */
interface DroppedItem<F> {
  kind: string;
  webkitGetAsEntry: () => { isDirectory: boolean } | null;
  getAsFile: () => F | null;
}

/** What one drop or pick held: its files in order, and how many folders, which are never uploaded. */
export interface Drop<F = File> {
  files: F[];
  folders: number;
}

/**
 * What a drop held. A folder also comes as a bogus empty file, so it is told apart by its entry;
 * text and links dragged along are left out.
 */
export function droppedFiles<F>(items: Iterable<DroppedItem<F>>): Drop<F> {
  const files: F[] = [];
  let folders = 0;
  for (const item of items) {
    if (item.kind !== 'file') continue;
    if (item.webkitGetAsEntry()?.isDirectory) {
      folders += 1;
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return { files, folders };
}
