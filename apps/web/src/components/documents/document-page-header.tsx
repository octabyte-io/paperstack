'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { Pill } from '@paperstack/ui/components/pill';
import { useNow } from '@paperstack/ui/lib/use-now';
import { Check, Download, Link2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { EditInPlace } from '@/components/documents/edit-in-place';
import { FolderTrail } from '@/components/folders/folder-trail';
import { LimitedTag } from '@/components/folders/limited-mark';
import { useCopied } from '@/components/use-copied';
import { downloadAddress, downloadButtonText, downloadLabel } from '@/document-download';
import { editedLine } from '@/document-edit';
import { documentPageLink } from '@/document-link';
import type { Document } from '@/document-list';
import type { TrailStep } from '@/folder-tree';
import { shortVersionName } from '@/version-restore';

/** Copy link: copies the full address of the document page of `id`, ticking once copied. */
function CopyPageLink({ id }: { id: string }) {
  const { copied, copy } = useCopied();
  const Icon = copied ? Check : Link2;
  const label = copied ? 'Link copied' : 'Copy link';
  return (
    <Button
      aria-label={label}
      title={label}
      className="max-sm:size-10 max-sm:px-0"
      onClick={() => {
        copy(documentPageLink(window.location.href, id));
      }}
    >
      <Icon aria-hidden className={copied ? 'text-success' : undefined} strokeWidth={1.75} />
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}

/** Download, with the file's size: the current version, saved under its file name. */
function DownloadFile({ document }: { document: Document }) {
  return (
    <a
      href={downloadAddress(document.id)}
      download
      aria-label={downloadLabel(document.title)}
      className={buttonVariants({ variant: 'primary', className: 'max-sm:size-10 max-sm:px-0' })}
    >
      <Download aria-hidden />
      <span className="max-sm:hidden">{downloadButtonText(document.sizeBytes)}</span>
    </a>
  );
}

/**
 * The document page's header: the folder `trail` above the title
 * (changed in place for someone who may edit, `canEdit`), its vN pill, the "Limited" tag on a
 * limited document and who changed it last; then Copy link, `upload` (Upload new version, for
 * someone who may), Download with the size (given `canDownload`), the plugins' `pluginButtons`
 * and the ⋯ `menu`.
 */
export function DocumentPageHeader({
  document,
  trail,
  canEdit,
  canDownload,
  onSaved,
  upload,
  pluginButtons,
  menu,
}: {
  document: Document;
  trail: readonly TrailStep[];
  canEdit: boolean;
  canDownload: boolean;
  onSaved: (document: Document) => void;
  upload?: ReactNode;
  pluginButtons?: ReactNode;
  menu?: ReactNode;
}) {
  const now = useNow();
  const edited = now && editedLine(document, now);
  return (
    <header className="flex flex-wrap items-end justify-between gap-3 px-4 pt-4 pb-3 sm:px-5">
      <div className="min-w-0 flex-1 basis-72">
        <div className="mb-0.5 text-label text-ink-3">
          <FolderTrail trail={trail} />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {/* Named by the title: from its content it would be named by the button, "Edit title". */}
          <h1
            aria-label={document.title}
            className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere"
          >
            <EditInPlace
              document={document}
              canEdit={canEdit}
              onSaved={onSaved}
              field="title"
              label="Title"
            >
              {document.title}
            </EditInPlace>
          </h1>
          <Pill>{shortVersionName(document.versionNumber)}</Pill>
          {document.limited && <LimitedTag />}
        </div>
        {edited && (
          <p className="mt-0.5 text-sm text-ink-2">
            <time dateTime={document.updatedAt} title={edited.full}>
              {edited.text}
            </time>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {pluginButtons}
        <CopyPageLink id={document.id} />
        {upload}
        {canDownload && <DownloadFile document={document} />}
        {menu}
      </div>
    </header>
  );
}
