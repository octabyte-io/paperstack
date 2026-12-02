'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { OverflowTabs } from '@paperstack/ui/components/overflow-tabs';
import { Pill } from '@paperstack/ui/components/pill';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState } from 'react';
import { DocumentActivity } from '@/components/documents/document-activity';
import { DescriptionInPlace } from '@/components/documents/description-in-place';
import { DocumentAccessSection } from '@/components/documents/document-access-section';
import { DocumentActionsMenu } from '@/components/documents/document-actions-menu';
import { DocumentFacts } from '@/components/documents/document-facts';
import { DocumentFieldsSection } from '@/components/documents/document-fields-section';
import { DocumentFolderField } from '@/components/documents/document-folder-field';
import { DocumentPageHeader } from '@/components/documents/document-page-header';
import {
  PluginTabPanel,
  type PluginTabValue,
  useDocumentTabs,
} from '@/components/documents/document-tabs';
import { DocumentTagsSection } from '@/components/documents/document-tags-section';
import { PreviewBody } from '@/components/documents/preview-body';
import { UploadNewVersion } from '@/components/documents/upload-new-version';
import { useDocumentMove } from '@/components/documents/use-document-move';
import { useDocumentPlugins } from '@/components/documents/use-document-plugins';
import { useTrashUndo } from '@/components/documents/use-trash-undo';
import { useVersionRestore } from '@/components/documents/use-version-restore';
import { useVersionToast } from '@/components/documents/use-version-toast';
import { VersionHistory } from '@/components/documents/version-history';
import type { Document } from '@/document-list';
import { folderAddress, type Folder, folderTree, type FolderTree, trailOf } from '@/folder-tree';
import { documentAccessAt, type FolderLevel, mayMoveDocument } from '@/levels';
import type { DocumentAccess } from '@/signed-in';
import type { UploadLimits } from '@/upload-limits';
import { olderVersionTag, type Version } from '@/version-history';

/** The document page's own tabs, before the plugins' tabs under "More". */
const ownTabs = [
  { value: 'details', label: 'Details' },
  { value: 'access', label: 'Access' },
  { value: 'versions', label: 'Versions' },
] as const;

/** The tab with the document's audit entries, after Versions, for those who may read the log. */
const activityTab = { value: 'activity', label: 'Activity' } as const;

/** The page keeps no "Page N of M": the file side scrolls on its own. */
const noPageCount = () => undefined;

/** The page's own tabs' values. */
type OwnTab = (typeof ownTabs)[number]['value'] | typeof activityTab.value;

type PageTab = OwnTab | PluginTabValue;

/** Where the document sits, for its trail: Documents, the folders above it, then its own folder. */
function documentTrail(tree: FolderTree, document: Document) {
  const node = document.folder ? tree.find(document.folder.id) : undefined;
  if (!node) return [{ label: 'Documents', href: '/' }];
  return [
    ...trailOf(node),
    { label: node.folder.name, href: folderAddress(node.folder.id), limited: node.folder.limited },
  ];
}

/**
 * The left side: the file drawn as the viewer draws it, on a solid surface (capped to part of the
 * screen on phones, above the tabs). An `older` version picked from Versions shows in its place,
 * tagged, with a way back to the current one (`onCurrent`).
 */
function FileSide({
  document,
  older,
  canDownload,
  onCurrent,
}: {
  document: Document;
  older: Version | undefined;
  canDownload: boolean;
  onCurrent: () => void;
}) {
  return (
    <section
      aria-label="File"
      className="flex h-[45dvh] min-h-64 flex-col overflow-hidden border-line bg-surface-2 max-lg:border-b lg:sticky lg:top-20 lg:h-[calc(100dvh-6.5rem)] lg:flex-1 lg:border-r"
    >
      {older && (
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <Pill tone="warning">{olderVersionTag(older)}</Pill>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onCurrent}>
            Show the current version
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <PreviewBody
          // A new or older version draws afresh.
          key={
            older ? `older-${String(older.number)}` : `current-${String(document.versionNumber)}`
          }
          document={document}
          version={older}
          canDownload={canDownload}
          onPage={noPageCount}
        />
      </div>
    </section>
  );
}

/** What shows in place of the page once the document is gone from it: a calm line and a way on. */
function Gone({ line, children }: { line: string; children?: ReactNode }) {
  return (
    <div className="p-4 sm:p-5">
      <Alert tone="info" title={line}>
        {children}
      </Alert>
    </div>
  );
}

/**
 * The document page of `document`: its header (see {@link DocumentPageHeader}), the current file
 * on the left (on top on phones) and the Details, Access and Versions tabs on the right (and
 * Activity, the document's audit entries, for someone who may read the audit log), then the
 * plugins' tabs always under "More". Each part offers only what the role (`DocumentAccess`) and
 * the document's level both allow, and every change shows at once. Details holds the description,
 * folder, tags, the plugins' sections, every field and the facts with the plugins' fact lines;
 * Access who has access (changed by someone with Manage access); Versions the history, whose
 * Preview shows a version on the left and whose Restore makes it the newest. A document moved to
 * the trash, or that the person can't see any more after changing its access, leaves the page
 * with a notice (Undo brings a trashed one back).
 */
export function DocumentPage({
  document: first,
  folders,
  limits,
  topLevel,
  ...access
}: {
  document: Document;
  /** Every folder of the organization, for the trail and the Folder field. */
  folders: Folder[];
  limits: UploadLimits;
  /** The person's level at the top, for where the Folder field may move it. */
  topLevel: FolderLevel;
} & DocumentAccess) {
  const router = useRouter();
  const [document, setDocument] = useState(first);
  const [gone, setGone] = useState<'trashed' | 'lost'>();
  const [tab, setTab] = useState<PageTab>('details');
  const [older, setOlder] = useState<Version>();
  const tree = useMemo(() => folderTree(folders), [folders]);
  const { canEdit, canDownload, canDelete, person, me, seesEverything } = documentAccessAt(
    access,
    document.level,
  );
  const saved = (after: Document) => {
    setDocument(after);
  };
  const move = useDocumentMove({ tree, placed: saved, glow: () => undefined });
  const versions = useVersionToast({
    limits,
    saved,
    showHistory: () => {
      setTab('versions');
    },
  });
  const restoring = useVersionRestore(saved);
  const restore = restoring.forDocument(document.id);
  const trash = useTrashUndo({
    closeDetails: () => {
      setGone('trashed');
    },
    removed: () => undefined,
    restored: () => {
      setGone(undefined);
    },
  });
  const inTrash = gone !== undefined;
  const plugins = useDocumentPlugins({ openId: document.id, onSaved: saved });
  const parts = plugins.parts(document, person, inTrash);
  const strip = useDocumentTabs<OwnTab>({
    own: access.canViewAudit ? [...ownTabs, activityTab] : ownTabs,
    chosen: tab,
    document,
    pluginTabs: parts.pluginTabs,
  });
  const { shown } = strip;
  const editing = { document, canEdit, onSaved: saved };

  if (gone)
    return (
      <>
        {gone === 'trashed' ? (
          <Gone line={`${document.title} is in the trash.`} />
        ) : (
          <Gone line={`You can't see ${document.title} any more.`}>
            <Link href="/" className="font-medium text-accent hover:underline">
              Go to Documents
            </Link>
          </Gone>
        )}
        {trash.toast}
      </>
    );

  return (
    <>
      <DocumentPageHeader
        document={document}
        trail={documentTrail(tree, document)}
        canEdit={canEdit}
        canDownload={canDownload}
        onSaved={saved}
        pluginButtons={plugins.buttons(document, inTrash)}
        upload={
          canEdit && (
            <UploadNewVersion
              document={document}
              {...versions.newVersions}
              labelled
              onRestore={(number) => {
                restore.restore(number, document.versionNumber);
              }}
              disabled={restore.running !== undefined}
            />
          )
        }
        menu={
          <DocumentActionsMenu
            documentId={document.id}
            canDownload={false}
            pluginItems={parts.pluginActions}
            onTrash={canDelete ? trash.trashOutcome(document) : undefined}
          />
        }
      />
      <div className="flex flex-1 flex-col border-t border-line lg:flex-row">
        <FileSide
          document={document}
          older={older}
          canDownload={canDownload}
          onCurrent={() => {
            setOlder(undefined);
          }}
        />
        <div className="min-w-0 px-4 pt-3 pb-6 sm:px-5 lg:w-[26rem] lg:shrink-0 xl:w-[30rem]">
          <OverflowTabs
            label="Show"
            tabs={strip.tabs}
            kept={strip.kept}
            folded={strip.kept}
            value={strip.value}
            onChange={setTab}
          />
          {shown === 'details' && (
            <div role="tabpanel" aria-label="Details">
              <DescriptionInPlace {...editing} />
              <DocumentFolderField
                document={document}
                tree={tree}
                topLevel={topLevel}
                canMove={mayMoveDocument(canEdit, document.level)}
                seesEverything={seesEverything ?? false}
                move={(to) => move.move(document, to)}
                folderMade={() => {
                  router.refresh();
                }}
              />
              <DocumentTagsSection {...editing} canCreate={access.canCreateTags} />
              {parts.pluginSections}
              <DocumentFieldsSection {...editing} me={me} />
              <DocumentFacts {...editing} pluginFacts={parts.pluginFacts} />
            </div>
          )}
          {shown === 'access' && (
            <div role="tabpanel" aria-label="Access">
              <DocumentAccessSection
                document={document}
                manager={
                  access.canManageAccess && me
                    ? { userId: me.id, seesEverything: seesEverything ?? false }
                    : undefined
                }
                follow={{
                  onSaved: saved,
                  onLost: () => {
                    setGone('lost');
                    router.refresh();
                  },
                }}
              />
            </div>
          )}
          {shown === 'versions' && (
            <div role="tabpanel" aria-label="Versions">
              <VersionHistory
                key={`${String(document.versionNumber)}-${String(restoring.refreshes)}`}
                document={document}
                canDownload={canDownload}
                restore={canEdit ? restore : undefined}
                onPreview={setOlder}
              />
            </div>
          )}
          {shown === 'activity' && (
            <div role="tabpanel" aria-label="Activity">
              <DocumentActivity id={document.id} />
            </div>
          )}
          {typeof shown === 'object' && parts.pluginTabs && (
            <PluginTabPanel shown={shown} pluginTabs={parts.pluginTabs} />
          )}
        </div>
      </div>
      {plugins.view}
      {restoring.toast}
      {versions.toast}
      {move.toast}
      {trash.toast}
    </>
  );
}
