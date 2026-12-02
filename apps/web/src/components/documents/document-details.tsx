'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { FloatingPanel, type PanelLayer } from '@paperstack/ui/components/floating-panel';
import { useNow } from '@paperstack/ui/lib/use-now';
import { Check, Download, Eye, Link2, SquareArrowOutUpRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import { DocumentActionsMenu } from '@/components/documents/document-actions-menu';
import { DocumentQuickFacts } from '@/components/documents/document-facts';
import { DocumentTagsSection } from '@/components/documents/document-tags-section';
import { DocumentFieldsSection } from '@/components/documents/document-fields-section';
import { DocumentFolderField } from '@/components/documents/document-folder-field';
import { EditInPlace } from '@/components/documents/edit-in-place';
import { FirstPage } from '@/components/documents/page-tile';
import { LimitedTag } from '@/components/folders/limited-mark';
import { useCopied } from '@/components/use-copied';
import { editedLine } from '@/document-edit';
import { documentPageAddress, documentPageLink } from '@/document-link';
import { downloadAddress, downloadLabel } from '@/document-download';
import type { Document } from '@/document-list';
import type { MoveToTrashOutcome } from '@/document-trash';
import type { Place } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import { type FolderLevel, mayMoveDocument } from '@/levels';
import type { ListedUser } from '@/user-list';

/**
 * What may be done in the panel (as the role and the document's level both allow), and where a
 * saved edit goes.
 */
interface Editing {
  /** Whether the signed-in person may edit details (`documents.edit`, and Edit in the folder). */
  canEdit: boolean;
  /** Whether the signed-in person may download (`documents.download`, and Download in the folder). */
  canDownload: boolean;
  /** Whether the signed-in person may make new tags (`tags.create`). */
  canCreateTags: boolean;
  /** The signed-in user, whom "Me" in a user field picks. */
  me?: ListedUser | undefined;
  /** Whether they see everything (the Owner and Admins), so may move a document to more people. */
  seesEverything?: boolean | undefined;
  onSaved: (document: Document) => void;
  /** The organization's folders, for the Folder field. */
  tree: FolderTree;
  /** The signed-in person's level at the top, from `/me`, for where the Folder field may move it. */
  topLevel: FolderLevel;
  /** Moves `document` to the folder `to` (the top when `null`), answering why not when it couldn't. */
  onMove: (document: Document, to: Place) => Promise<string | undefined>;
  /** Hears of a folder made from the Folder field. */
  onFolderMade: () => void;
}

/**
 * The large first page of `document` on a solid surface, with a Preview button (given `onPreview`)
 * showing over it while it is hovered or has the focus (always on phones, which have no hover).
 */
function FirstPageCard({
  document,
  onPreview,
}: {
  document: Document;
  onPreview?: (() => void) | undefined;
}) {
  return (
    <figure
      aria-label="First page"
      className="group relative mt-2 grid aspect-4/3 place-items-center overflow-hidden rounded-panel border border-line bg-surface-2"
    >
      <FirstPage document={document} iconSize="size-14" />
      {onPreview && (
        <Button
          size="sm"
          onClick={onPreview}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow motion-reduce:transition-none md:opacity-0 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100"
        >
          <Eye aria-hidden />
          Preview
        </Button>
      )}
    </figure>
  );
}

/**
 * The panel's quick look: the large first page (with a Preview button given `onPreview`), the
 * title (changed in place for someone who may edit) with the "Limited" tag on a limited document
 * and who last changed it, Open details (the document page) with a Download icon beside it (for
 * someone who may download), the folder (picked in place), the tags, only the fields filled in, a
 * short facts card ending with the plugins' fact lines (`pluginFacts`), and a line pointing to the
 * document page for the rest.
 */
function QuickLook({
  document,
  canEdit,
  canCreateTags,
  me,
  seesEverything,
  onSaved,
  tree,
  topLevel,
  onMove,
  onFolderMade,
  onPreview,
  canDownload,
  pluginFacts,
}: {
  document: Document;
  onPreview?: (() => void) | undefined;
  pluginFacts?: ReactNode;
} & Editing) {
  const now = useNow();
  const edited = now && editedLine(document, now);
  const editing = { document, canEdit, onSaved };
  const page = documentPageAddress(document.id);
  return (
    <>
      <FirstPageCard document={document} onPreview={onPreview} />
      <div className="mt-3 flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-base leading-snug font-semibold break-words">
          <EditInPlace {...editing} field="title" label="Title">
            {document.title}
          </EditInPlace>
        </h2>
        {document.limited && (
          <span className="mt-0.5 shrink-0">
            <LimitedTag />
          </span>
        )}
      </div>
      {edited && (
        <p className="mt-0.5 text-xs text-ink-3">
          <time dateTime={document.updatedAt} title={edited.full}>
            {edited.text}
          </time>
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Link
          href={page}
          className={buttonVariants({
            variant: 'primary',
            size: 'lg',
            className: 'flex-1 focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
          })}
        >
          <SquareArrowOutUpRight aria-hidden />
          Open details
        </Link>
        {canDownload && (
          <a
            href={downloadAddress(document.id)}
            download
            aria-label={downloadLabel(document.title)}
            title="Download"
            className={buttonVariants({ size: 'icon', className: 'size-10' })}
          >
            <Download aria-hidden />
          </a>
        )}
      </div>
      <DocumentFolderField
        document={document}
        tree={tree}
        topLevel={topLevel}
        canMove={mayMoveDocument(canEdit, document.level)}
        seesEverything={seesEverything ?? false}
        move={(to) => onMove(document, to)}
        folderMade={onFolderMade}
      />
      <DocumentTagsSection {...editing} canCreate={canCreateTags} />
      <DocumentFieldsSection {...editing} me={me} filledOnly />
      <DocumentQuickFacts document={document} pluginFacts={pluginFacts} />
      <p className="mt-4 text-sm text-ink-3">
        Who has access, versions, every field and the rest is on the{' '}
        <Link href={page} className="font-medium text-accent hover:underline">
          document page
        </Link>
        .
      </p>
    </>
  );
}

/** The panel header's Copy link icon: copies the full address of the document's page. */
function CopyLink({ id }: { id: string }) {
  const { copied, copy } = useCopied();
  const Icon = copied ? Check : Link2;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={copied ? 'Link copied' : 'Copy link'}
      title={copied ? 'Link copied' : 'Copy link'}
      onClick={() => {
        copy(documentPageLink(window.location.href, id));
      }}
    >
      <Icon className={copied ? 'text-success' : undefined} strokeWidth={1.75} />
    </Button>
  );
}

/**
 * A list's details panel for `document`, floating in from the right while `open`: a quick look
 * (see `QuickLook`) whose Open details leads to the document page, which holds the rest (who has
 * access, versions, every field, the plugins' tabs and sections). Its header holds the plugins'
 * `pluginButtons`, Copy link (the document page's address) and the ⋯ menu: Download (for someone
 * who may), the plugins' `pluginActions`, and Move to trash given `onTrash`. `onPreview` adds a
 * Preview button opening the document in the viewer; on the `viewer` layer the panel floats over
 * the viewer instead of the page.
 */
export function DocumentDetails({
  document,
  open,
  onClose,
  onPreview,
  layer,
  pluginButtons,
  pluginActions = [],
  onTrash,
  pluginFacts,
  ...editing
}: Editing & {
  /** The last document opened; kept while the panel slides out. */
  document: Document | undefined;
  open: boolean;
  onClose: () => void;
  /** Opens the document in the viewer, from the Preview button. */
  onPreview?: ((document: Document) => void) | undefined;
  layer?: PanelLayer | undefined;
  /** The plugins' toolbar buttons on the document, beside Copy link. */
  pluginButtons?: ReactNode;
  /** The plugins' action items on the document, in the ⋯ menu. */
  pluginActions?: readonly ReactElement[];
  /** Offers Move to trash in the ⋯ menu, hearing what came of it. */
  onTrash?: ((outcome: MoveToTrashOutcome) => void) | undefined;
  /** The plugins' fact lines on the document, at the end of its facts card. */
  pluginFacts?: ReactNode;
}) {
  return (
    <FloatingPanel
      open={open && document !== undefined}
      onClose={onClose}
      label={document ? `Details for ${document.title}` : 'Details'}
      title="Details"
      closeLabel="Close details"
      layer={layer}
      actions={
        document && (
          <>
            {pluginButtons}
            <CopyLink id={document.id} />
            <DocumentActionsMenu
              documentId={document.id}
              canDownload={editing.canDownload}
              pluginItems={pluginActions}
              onTrash={onTrash}
            />
          </>
        )
      }
    >
      {/* The quick look starts afresh for another document. */}
      {document && (
        <QuickLook
          key={document.id}
          document={document}
          {...editing}
          pluginFacts={pluginFacts}
          onPreview={
            onPreview &&
            (() => {
              onPreview(document);
            })
          }
        />
      )}
    </FloatingPanel>
  );
}
