import { ActionBox } from '@paperstack/ui/components/action-box';
import { Upload } from 'lucide-react';
import { NoMatches } from '@/components/documents/document-filter';
import { EmptyNote } from '@/components/empty-note';
import { type UploadLimits, uploadHint } from '@/upload-limits';

/**
 * What an empty place shows: no matches while `filtering`; for someone who may upload (`upload`),
 * an upload box ("Upload your first documents" at the top, "Upload to <folder>" in a folder, with
 * a hint about New folder for someone who may make folders), lit up while files are `dragging`
 * over the page; for anyone else a plain note ("No documents yet", "This folder is empty").
 */
export function EmptyPlace({
  filtering,
  inFolder,
  place,
  upload,
  canMakeFolders,
}: {
  filtering: boolean;
  /** Whether the place is a folder, not the top. */
  inFolder: boolean;
  /** The place's name. */
  place: string;
  upload?: { limits: UploadLimits; dragging: boolean; pick: () => void } | undefined;
  canMakeFolders: boolean;
}) {
  if (filtering) return <NoMatches />;
  if (!upload)
    return inFolder ? (
      <EmptyNote title="This folder is empty">
        Documents and folders put here will show here.
      </EmptyNote>
    ) : (
      <div className="p-4 sm:p-5">
        <EmptyNote title="No documents yet">Documents your team uploads will show here.</EmptyNote>
      </div>
    );
  return (
    <div className="p-4 sm:p-5">
      <ActionBox
        icon={Upload}
        title={inFolder ? `Upload to ${place}` : 'Upload your first documents'}
        className={upload.dragging ? 'border-accent bg-accent/10' : undefined}
        onClick={upload.pick}
      >
        Drop files here, or click to choose · {uploadHint(upload.limits)}
      </ActionBox>
      {inFolder && canMakeFolders && (
        <p className="mt-3 text-center text-sm text-ink-2">
          To make a folder inside {place}, choose New › New folder.
        </p>
      )}
    </div>
  );
}
