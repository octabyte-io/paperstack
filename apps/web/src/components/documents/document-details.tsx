'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import { FloatingPanel, type PanelLayer } from '@paperstack/ui/components/floating-panel';
import { useNow } from '@paperstack/ui/lib/use-now';
import { OverflowTabs } from '@paperstack/ui/components/overflow-tabs';
import { Check, Download, Eye, Link2 } from 'lucide-react';
import { Fragment, type ReactElement, type ReactNode, useState } from 'react';
import { DocumentActionsMenu } from '@/components/documents/document-actions-menu';
import { typeIcons } from '@/components/documents/document-type-icons';
import { DocumentAccessSection } from '@/components/documents/document-access-section';
import { DocumentFacts } from '@/components/documents/document-facts';
import { DocumentTagsSection } from '@/components/documents/document-tags-section';
import { DocumentFieldsSection } from '@/components/documents/document-fields-section';
import { DocumentFolderField } from '@/components/documents/document-folder-field';
import { DescriptionInPlace } from '@/components/documents/description-in-place';
import { EditInPlace } from '@/components/documents/edit-in-place';
import { UploadNewVersion } from '@/components/documents/upload-new-version';
import { useVersionRestore } from '@/components/documents/use-version-restore';
import { VersionHistory } from '@/components/documents/version-history';
import { LimitedTag } from '@/components/folders/limited-mark';
import { useCopied } from '@/components/use-copied';
import { editedLine } from '@/document-edit';
import { panelLink } from '@/document-link';
import { downloadAddress, downloadButtonText, downloadLabel } from '@/document-download';
import { typeName } from '@/document-format';
import type { Document } from '@/document-list';
import type { MoveToTrashOutcome } from '@/document-trash';
import { type SectionOn, shownTabTitle } from '@/plugin-ui';
import type { Place } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import { type FolderLevel, mayMoveDocument } from '@/levels';
import type { UploadLimits } from '@/upload-limits';
import type { ListedUser } from '@/user-list';
import type { Version } from '@/version-history';
import type { SavedVersion } from '@/version-upload';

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
  /**
   * Whether the signed-in person's role may change who has access to a document
   * (`documents.manageAccess`); they do where they hold Manage access on it.
   */
  canManageAccess?: boolean | undefined;
  /** The signed-in user, whom "Me" in a user field picks. */
  me?: ListedUser | undefined;
  /** Whether they see everything (the Owner and Admins), so may move a document to more people. */
  seesEverything?: boolean | undefined;
  onSaved: (document: Document) => void;
  /** Hears that the signed-in person can't see `document` any more, after changing its access. */
  onLost?: ((document: Document) => void) | undefined;
  /** The organization's folders, for the Folder field. */
  tree: FolderTree;
  /** The signed-in person's level at the top, from `/me`, for where the Folder field may move it. */
  topLevel: FolderLevel;
  /** Moves `document` to the folder `to` (the top when `null`), answering why not when it couldn't. */
  onMove: (document: Document, to: Place) => Promise<string | undefined>;
  /** Hears of a folder made from the Folder field. */
  onFolderMade: () => void;
}

/** What adding a version needs: the install's upload limits, and who hears of each one saved. */
interface NewVersions {
  limits: UploadLimits;
  /** Gets the document once its new version is saved, with the toast's words. */
  onUploaded: (uploaded: SavedVersion) => void;
}

/**
 * The panel's contents: the type icon (with a Preview button given `onPreview`), title (with the
 * "Limited" tag on a limited document), who last changed the details, the description,
 * the folder (picked in place), the download button (saving under the file name; for someone who may download),
 * "Who has access", the tags, the plugin sections (`pluginSections`), the fields and the facts card
 * (ending with the plugins' fact lines, `pluginFacts`). The title, description, folder and file name are changed in place for someone who
 * may edit.
 */
function Details({
  document,
  canEdit,
  canCreateTags,
  canManageAccess = false,
  me,
  seesEverything,
  onSaved,
  onLost,
  tree,
  topLevel,
  onMove,
  onFolderMade,
  onPreview,
  canDownload,
  pluginSections,
  pluginFacts,
}: {
  document: Document;
  onPreview?: (() => void) | undefined;
  pluginSections?: ReactNode;
  pluginFacts?: ReactNode;
} & Editing) {
  const now = useNow();
  const type = typeName(document.mimeType);
  const { icon: Icon, color } = typeIcons[type];
  const edited = now && editedLine(document, now);
  const editing = { document, canEdit, onSaved };
  return (
    <>
      <div className="mt-2 flex aspect-4/3 flex-col items-center justify-center gap-2 rounded-panel border border-line bg-surface">
        <Icon aria-hidden className={`size-14 ${color}`} strokeWidth={1.25} />
        {onPreview && (
          <Button size="sm" onClick={onPreview}>
            <Eye aria-hidden />
            Preview
          </Button>
        )}
      </div>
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
      <DescriptionInPlace {...editing} />
      <DocumentFolderField
        document={document}
        tree={tree}
        topLevel={topLevel}
        canMove={mayMoveDocument(canEdit, document.level)}
        seesEverything={seesEverything ?? false}
        move={(to) => onMove(document, to)}
        folderMade={onFolderMade}
      />
      {canDownload && (
        <a
          href={downloadAddress(document.id)}
          download
          aria-label={downloadLabel(document.title)}
          className={buttonVariants({
            variant: 'primary',
            size: 'lg',
            className: 'mt-3 w-full focus-visible:ring-offset-2 focus-visible:ring-offset-surface',
          })}
        >
          <Download aria-hidden />
          {downloadButtonText(document.sizeBytes)}
        </a>
      )}
      <DocumentAccessSection
        document={document}
        manager={
          canManageAccess && me
            ? { userId: me.id, seesEverything: seesEverything ?? false }
            : undefined
        }
        follow={{ onSaved, onLost: onLost ?? (() => undefined) }}
      />
      <DocumentTagsSection {...editing} canCreate={canCreateTags} />
      {pluginSections}
      <DocumentFieldsSection {...editing} me={me} />
      <DocumentFacts
        document={document}
        canEdit={canEdit}
        onSaved={onSaved}
        pluginFacts={pluginFacts}
      />
    </>
  );
}

/** The panel header's Copy link icon: copies the full address of the list with this panel open. */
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
        copy(panelLink(window.location.href, id));
      }}
    >
      <Icon className={copied ? 'text-success' : undefined} strokeWidth={1.75} />
    </Button>
  );
}

/**
 * The tabs of the details panel: the document's details, its history of versions, and a plugin's
 * tab (`plugin:<name>/<key>`).
 */
export type DetailsTab = 'details' | 'versions' | `plugin:${string}`;

const detailsTabs = [
  { value: 'details', label: 'Details' },
  { value: 'versions', label: 'Versions' },
] as const satisfies { value: DetailsTab; label: string }[];

/** The plugin tabs a document shows, and how each one's body is drawn. */
interface PluginTabs {
  /** The plugin tabs, in their order, after Details and Versions. */
  entries: readonly SectionOn[];
  /** Draws `entry`'s body, or the line saying its plugin was turned off (`off`). */
  body: (entry: SectionOn, off: boolean) => ReactNode;
}

/** The tab value of the plugin tab `entry`. */
const pluginTab = ({ plugin, section }: SectionOn): DetailsTab =>
  `plugin:${plugin.name}/${section.key}`;

/** A plugin tab in the strip: its title cut short, the full one on hover when cut. */
const stripTab = (entry: SectionOn) => {
  const { title } = entry.section;
  const label = shownTabTitle(title);
  return { value: pluginTab(entry), label, title: label === title ? undefined : title };
};

/**
 * What the panel shows for the `chosen` tab on `document`: Details or Versions, a plugin tab of
 * `entries`, or the plugin tab `kept` last showed on this document, its plugin since turned off
 * (`off`); Details when the chosen plugin tab doesn't show on this document.
 */
function shownTab(
  chosen: DetailsTab,
  entries: readonly SectionOn[],
  kept: KeptTab | undefined,
  document: Document,
): 'details' | 'versions' | { entry: SectionOn; off: boolean } {
  if (chosen === 'details' || chosen === 'versions') return chosen;
  const live = entries.find((entry) => pluginTab(entry) === chosen);
  if (live) return { entry: live, off: false };
  if (kept && pluginTab(kept.entry) === chosen && kept.documentId === document.id)
    return { entry: kept.entry, off: true };
  return 'details';
}

/** The plugin tab last shown, on which document: its label stays once its plugin is turned off. */
interface KeptTab {
  entry: SectionOn;
  documentId: string;
}

/**
 * The Documents list's details panel for `document`, floating in from the right while `open`,
 * with Copy link in its header (and "Upload new version" for someone who may edit, given
 * `newVersions`) and a Details | Versions tab pair on top, then the plugins' `pluginTabs` (those
 * that don't fit under "More ▾"). The panel keeps its own
 * tab unless given `tab`, which lets the page switch it (to Versions, say) through
 * `onTabChange`. `pluginButtons` sit beside Copy link, then the ⋯ menu: Download (for someone who
 * may), the plugins' `pluginActions`, and Move to trash given `onTrash`. `bottom` sits under the details, such as Move to trash. Someone who may edit
 * restores older versions from the Versions tab, or with Restore vN when the file picked for a new
 * version is the same as an older one; the restored document goes to `onSaved`, and "Upload new
 * version" is greyed out while a restore runs. A version is previewed from
 * the Versions tab through `onPreviewVersion`, given the document and the older version (none for
 * the current one). `onPreview` adds a Preview button opening the document in the viewer; on the
 * `viewer` layer the panel floats over the viewer instead of the page.
 */
export function DocumentDetails({
  document,
  open,
  onClose,
  canEdit,
  canDownload,
  canCreateTags,
  canManageAccess,
  me,
  seesEverything,
  onSaved,
  onLost,
  tree,
  topLevel,
  onMove,
  onFolderMade,
  bottom,
  tab,
  onTabChange,
  newVersions,
  onPreview,
  layer,
  onPreviewVersion,
  pluginButtons,
  pluginActions = [],
  onTrash,
  pluginSections,
  pluginFacts,
  pluginTabs,
}: Editing & {
  /** The last document opened; kept while the panel slides out. */
  document: Document | undefined;
  open: boolean;
  onClose: () => void;
  bottom?: ReactNode;
  /** The tab shown, when the page chooses it; the panel's own choice when left out. */
  tab?: DetailsTab;
  onTabChange?: (tab: DetailsTab) => void;
  newVersions?: NewVersions | undefined;
  /** Opens the document in the viewer, from the Preview button. */
  onPreview?: ((document: Document) => void) | undefined;
  layer?: PanelLayer | undefined;
  onPreviewVersion?: ((document: Document, older: Version | undefined) => void) | undefined;
  /** The plugins' toolbar buttons on the document, beside Copy link. */
  pluginButtons?: ReactNode;
  /** The plugins' action items on the document, in the ⋯ menu. */
  pluginActions?: readonly ReactElement[];
  /** Offers Move to trash in the ⋯ menu, hearing what came of it. */
  onTrash?: ((outcome: MoveToTrashOutcome) => void) | undefined;
  /** The plugins' sections on the document, under Tags in the Details tab. */
  pluginSections?: ReactNode;
  /** The plugins' fact lines on the document, at the end of its Facts card. */
  pluginFacts?: ReactNode;
  /** The plugins' tabs on the document, after Details and Versions. */
  pluginTabs?: PluginTabs | undefined;
}) {
  const [ownTab, setOwnTab] = useState<DetailsTab>('details');
  const chosen = tab ?? ownTab;
  const entries = pluginTabs?.entries ?? [];
  const [kept, setKept] = useState<KeptTab>();
  const live = entries.find((entry) => pluginTab(entry) === chosen);
  if (
    live &&
    document &&
    (kept === undefined || pluginTab(kept.entry) !== chosen || kept.documentId !== document.id)
  )
    setKept({ entry: live, documentId: document.id });
  const shown = document && shownTab(chosen, entries, kept, document);
  const offTab = typeof shown === 'object' && shown.off ? [shown.entry] : [];
  const restoring = useVersionRestore(onSaved);
  const restore = document && restoring.forDocument(document.id);
  return (
    <>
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
              {canEdit && newVersions && (
                <UploadNewVersion
                  document={document}
                  {...newVersions}
                  onRestore={(number) => {
                    restore?.restore(number, document.versionNumber);
                  }}
                  disabled={restore?.running !== undefined}
                />
              )}
              {pluginButtons}
              <CopyLink id={document.id} />
              <DocumentActionsMenu
                documentId={document.id}
                canDownload={canDownload}
                pluginItems={pluginActions}
                onTrash={onTrash}
              />
            </>
          )
        }
      >
        {document && (
          <div className="mt-2">
            <OverflowTabs
              label="Show"
              tabs={[...detailsTabs, ...[...entries, ...offTab].map(stripTab)]}
              kept={detailsTabs.length}
              value={typeof shown === 'object' ? pluginTab(shown.entry) : (shown ?? 'details')}
              onChange={(picked) => {
                setOwnTab(picked);
                onTabChange?.(picked);
              }}
            />
          </div>
        )}
        {/* Each tab's contents start afresh for another document or version; keyed apart from what `bottom` keys. */}
        {document && shown === 'versions' && (
          <VersionHistory
            key={`versions-${document.id}-${String(document.versionNumber)}-${String(restoring.refreshes)}`}
            document={document}
            canDownload={canDownload}
            restore={canEdit ? restore : undefined}
            onPreview={
              onPreviewVersion &&
              ((older) => {
                onPreviewVersion(document, older);
              })
            }
          />
        )}
        {document && typeof shown === 'object' && pluginTabs && (
          // A plugin tab keeps showing, with new props, on another document.
          <div
            role="tabpanel"
            aria-label={shown.entry.section.title}
            key={pluginTab(shown.entry)}
            className="mt-3"
          >
            {pluginTabs.body(shown.entry, shown.off)}
          </div>
        )}
        {document && shown === 'details' && (
          <Fragment key={`details-${document.id}`}>
            <Details
              document={document}
              canEdit={canEdit}
              canDownload={canDownload}
              canCreateTags={canCreateTags}
              canManageAccess={canManageAccess}
              me={me}
              seesEverything={seesEverything}
              onSaved={onSaved}
              onLost={onLost}
              tree={tree}
              topLevel={topLevel}
              onMove={onMove}
              onFolderMade={onFolderMade}
              pluginSections={pluginSections}
              pluginFacts={pluginFacts}
              onPreview={
                onPreview &&
                (() => {
                  onPreview(document);
                })
              }
            />
            {bottom}
          </Fragment>
        )}
      </FloatingPanel>
      {restoring.toast}
    </>
  );
}
