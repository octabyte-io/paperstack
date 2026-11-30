'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { Archive, ChevronDown, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { BulkTagPicker } from '@/components/documents/bulk-tag-picker';
import {
  DocumentPanels,
  type PanelLink,
  shownIdOf,
  useDocumentPanels,
} from '@/components/documents/document-panels';
import { DocumentRow } from '@/components/documents/document-row';
import { DropSlot, TableHead } from '@/components/documents/document-table-parts';
import { EmptyPlace } from '@/components/documents/empty-place';
import { NewMenu } from '@/components/documents/new-menu';
import { OpenInSearch } from '@/components/documents/open-in-search';
import { PluginListActions } from '@/components/documents/plugin-list-actions';
import { useRowMenu } from '@/components/documents/row-menu';
import { BulkActionGate, SelectionBar } from '@/components/documents/selection-bar';
import { FilterNote, useDocumentFilter } from '@/components/documents/document-filter';
import { FilterField } from '@/components/documents/filter-field';
import { useExport } from '@/components/exports/export-provider';
import { FolderRow } from '@/components/folders/folder-row';
import { usePluginUIList } from '@/components/plugins/plugin-ui-registry';
import { FolderTrail } from '@/components/folders/folder-trail';
import { LimitedTag } from '@/components/folders/limited-mark';
import { FolderMenu } from '@/components/folders/folder-menu';
import { WhoHasAccess } from '@/components/folders/who-has-access';
import { useFolderActions } from '@/components/folders/use-folder-actions';
import { useDocumentMove } from '@/components/documents/use-document-move';
import { useDocumentPages } from '@/components/documents/use-document-pages';
import { useBulkTagging } from '@/components/documents/use-bulk-tagging';
import { useDocumentSelection } from '@/components/documents/use-document-selection';
import { useDropArea } from '@/components/documents/use-drop-area';
import { usePluginListActions } from '@/components/documents/use-plugin-list-actions';
import { useTrashUndo } from '@/components/documents/use-trash-undo';
import { useUploadPlace } from '@/components/documents/use-upload-place';
import { useVersionToast } from '@/components/documents/use-version-toast';
import { ShowMore } from '@/components/show-more';
import type { DocumentPage, Document } from '@/document-list';
import type { FolderAccess, Manager } from '@/folder-access';
import { contentsLine, type Folder, folderTree, placeName, trailOf } from '@/folder-tree';
import { bulkAction, type FolderLevel, levelIn, levelNotice, reaches } from '@/levels';
import { listActionLook } from '@/plugin-list-actions';
import { matchesFilter } from '@/tag-filter';
import type { DocumentAccess } from '@/signed-in';
import type { UploadLimits } from '@/upload-limits';

/**
 * The Documents page's content, at the top or in the open folder: the trail to the open folder
 * above its title, a line saying how many folders and documents it holds (and, for someone who
 * may upload, where uploads land), "Upload to <place>" and the New menu (New folder here, Upload
 * to <place>; a floating "+" on phones), then one table: its subfolders A to Z (the top folders
 * at the top), each with its ⋯ menu for someone who may make folders, then its documents newest
 * first with "Show more" while there are more; or, when there is nothing, an upload box ("Upload
 * your first documents" at the top, "Upload to <folder>" in a folder). Inside an `UploadProvider`
 * (someone who may upload) the buttons pick many files and files may be dropped anywhere on the
 * page (a dashed slot opens where they will land, or the upload box lights up), all landing in the
 * open folder (or at the top), which the upload panel follows, and each saved file joins the list
 * at once as a real row that glows. Without one there are no upload controls at all, and a plain
 * note ("No documents yet", "This folder is empty") in place of the upload box.
 * Every control shows only where the role and the person's level both allow it (the open folder's
 * `level`, `topLevel` at the top; each document's own `level`): Upload needs Upload, New folder
 * Edit, a document's Download needs Download. When the open folder's level (not the role) takes
 * something away, a plain notice says what and whom to ask.
 * The open details panel is in the address (`?document=<id>`), replaced in place; a link to a
 * document opens its panel at once, or a calm note when that document isn't available. A row's eye
 * icon, a double-click on the row or the details panel's Preview opens the document's file in the
 * floating viewer, over its details (`&preview`); the Versions tab's Preview opens an older version
 * there (`&preview=<number>`); the viewer's Info floats the details panel over it. On desktop the
 * viewer's previous/next buttons and the ← → keys step through the loaded rows, loading more at
 * the end. Each document row has its row menu (see `useRowMenu`), acting on that one document.
 */
export function DocumentList({
  folders,
  topDocumentCount,
  openFolderId,
  firstPage,
  limits,
  canEdit,
  canDownload,
  canCreateTags,
  canDelete,
  canManageAccess = false,
  seesEverything = false,
  canUpload,
  topLevel,
  canManageFolders,
  canDeleteFolders,
  accessManager,
  folderAccess,
  me,
  person,
  notice,
  linked,
  linkedPreview,
  linkedVersion,
}: {
  /** Every folder of the organization, flat, from `GET /api/v1/folders`. */
  folders: Folder[];
  /** How many documents sit at the top, in no folder, from the same list. */
  topDocumentCount: number;
  /** The folder the page shows, or none at the top. */
  openFolderId?: string | undefined;
  /** The first page of the documents directly in the open folder, or in no folder at the top. */
  firstPage: DocumentPage;
  /** The install's upload limits, from `GET /api/v1/uploads/limits`. */
  limits: UploadLimits;
  /** Whether the signed-in person's role may upload documents (`documents.upload`). */
  canUpload: boolean;
  /** The signed-in person's level at the top, from `/me`. */
  topLevel: FolderLevel;
  /** Whether the signed-in person may make and rename folders (`folders.manage`). */
  canManageFolders: boolean;
  /** Whether the signed-in person may delete folders (`folders.delete`). */
  canDeleteFolders: boolean;
  /**
   * Who is signed in, when their role may change who has access to a folder
   * (`folders.manageAccess`): they get "Who has access" on folders where they hold Manage access.
   */
  accessManager: Manager | undefined;
  /** Who has access to the open folder when it is limited and they manage it, for its access strip. */
  folderAccess?: FolderAccess | undefined;
  /** Shown between the heading and the list, such as the welcome for someone who just joined. */
  notice?: ReactNode;
} & DocumentAccess &
  PanelLink) {
  const router = useRouter();
  const filter = useDocumentFilter();
  const { filtering } = filter;
  const {
    list,
    loading,
    moreFailed,
    whyMoreFailed,
    showMore,
    added,
    edited,
    removed,
    restored,
    placed,
    leaveUnmatched,
    readAgain,
  } = useDocumentPages(firstPage, openFolderId, filter);
  const tree = useMemo(() => folderTree(folders), [folders]);
  const loadedIds = useMemo(() => list.items.map(({ id }) => id), [list.items]);
  const selection = useDocumentSelection(loadedIds, filter.changes);
  const filterIds = useMemo(() => filter.chosen.map(({ id }) => id), [filter.chosen]);
  // Rows a tag change took out of the filter stay, dimmed, while anything is selected; then they leave.
  const holding = selection.selecting;
  useEffect(() => {
    if (!holding) leaveUnmatched(filterIds);
  }, [holding, list, filterIds, leaveUnmatched]);
  const selectedRows = list.items.filter(({ id }) => selection.selected.has(id));
  const open = openFolderId === undefined ? undefined : tree.find(openFolderId);
  // A filter shows only matching documents, never folders.
  const subfolders = filtering ? [] : open ? open.children : tree.top;
  const place = placeName(open);
  const placeLevel = levelIn(folders, openFolderId, topLevel);
  const makesFolders = canManageFolders && reaches(placeLevel, 'edit');
  const levelNote =
    open &&
    levelNotice(
      { download: canDownload, upload: canUpload, edit: canEdit, delete: canDelete },
      open.folder.level,
      open.folder.name,
    );
  // The rows that glow, just uploaded or just edited, each with how many times, to replay the glow.
  const [fresh, setFresh] = useState<Readonly<Record<string, number>>>({});
  const glow = useCallback((id: string) => {
    setFresh((last) => ({ ...last, [id]: (last[id] ?? 0) + 1 }));
  }, []);
  // Each document saved into the place on show joins its list at once, glowing.
  const savedHere = useCallback(
    (document: Document) => {
      added(document);
      glow(document.id);
    },
    [added, glow],
  );
  const { uploads, add, openPicker, pickerInput, uploadedHere } = useUploadPlace({
    folders,
    tree,
    openFolderId,
    limits,
    filtering,
    mayUpload: reaches(placeLevel, 'upload'),
    onSavedHere: savedHere,
    onTrashedHere: removed,
  });
  const dragging = useDropArea(add);
  const folderActions = useFolderActions({
    folders,
    tree,
    openId: openFolderId,
    may: { manage: canManageFolders, delete: canDeleteFolders, seeEverything: seesEverything },
    topLevel,
  });
  const newActions = {
    newFolder: makesFolders
      ? () => {
          folderActions.newFolder(open?.folder);
        }
      : undefined,
    upload: uploads && { to: place, pick: openPicker },
  };
  const offersNew = makesFolders || uploads !== undefined;
  const count = list.items.length;
  // The folder list counts every document of a place; a filter only knows those loaded so far.
  const documentCount = filtering
    ? count
    : (open?.folder.documentCount ?? topDocumentCount) + uploadedHere;
  const empty = count === 0 && subfolders.length === 0;
  const access = {
    canEdit,
    canDownload,
    canCreateTags,
    canDelete,
    canManageAccess,
    seesEverything,
    me,
    person,
  };
  const panels = useDocumentPanels({
    linked,
    linkedPreview,
    linkedVersion,
    items: list.items,
    more: list.nextCursor !== null,
    loading,
    showMore,
  });
  const { detailsOf, detailsOpen, openDetails, openViewer, closeDetails, showSaved } = panels;
  // One read of the plugins serves the selection bar and the panels: on page open, as another
  // document shows, and when the tab gets the focus back.
  const pluginList = usePluginUIList(shownIdOf(panels) ?? 'list');
  const listActions = usePluginListActions({
    pluginList,
    cleared: selection.clear,
    readAgain,
    select: selection.selectOnly,
    seesRuns: person?.can.includes('plugins.manage') ?? false,
  });
  // Rows show selection boxes when the person may export at all (Export is always offered: its
  // dialog says "Nothing to export" when every ticked document is View-only), or when Tags (needing
  // Edit) or a plugin's list action could apply to a listed document.
  const openExport = useExport();
  const exportApplies = openExport !== undefined;
  const tagsApply =
    canEdit &&
    bulkAction(
      list.items.map(({ level }) => level),
      'edit',
    ).shows !== 'hidden';
  const selectable =
    tagsApply ||
    exportApplies ||
    listActions.entries.some((entry) => listActionLook(entry, list.items).shows !== 'hidden');
  const selecting = selectable && selection.selecting;
  const saved = (document: Document) => {
    edited(document);
    showSaved(document);
    glow(document.id);
  };
  // A new version shows on its row and panel at once; its toast's History opens the Versions tab.
  const versions = useVersionToast({
    limits,
    saved,
    showHistory: (document) => {
      if (!detailsOpen || detailsOf?.id !== document.id) openDetails(document);
      panels.setTab('versions');
    },
  });
  // A tag change shows on the rows, and on the details panel when it shows one of them.
  const showTagged = (documents: readonly Document[]) => {
    for (const document of documents) {
      edited(document);
      showSaved(document);
    }
  };
  const bulk = useBulkTagging({
    selected: selectedRows,
    show: showTagged,
    drop: selection.drop,
  });
  // A moved document leaves the open folder's list at once (or comes back to its place), and the
  // panel shows it in its new folder.
  const move = useDocumentMove({
    tree,
    placed: (document) => {
      placed(document, openFolderId ?? null);
      showSaved(document);
    },
    glow,
  });
  const trash = useTrashUndo({
    // Only the panel of the document trashed closes; a row menu may trash another.
    closeDetails: ({ id }) => {
      if (detailsOf?.id === id) closeDetails();
    },
    removed,
    restored: (document) => {
      restored(document);
      glow(document.id);
    },
  });
  const rowMenu = useRowMenu({
    items: list.items,
    access,
    tree,
    topLevel,
    openDetails,
    openViewer,
    show: showTagged,
    move: move.move,
    trashOutcome: trash.trashOutcome,
    folderMade: () => {
      router.refresh();
    },
    pluginList,
  });
  // The title, with the open folder's menu and "Who has access" beside it (`accessButton`).
  const heading = (accessButton?: ReactNode) => (
    <PageHeader
      trail={open && <FolderTrail trail={trailOf(open)} />}
      title={place}
      titleTag={open?.folder.limited && <LimitedTag />}
      titleMenu={
        open && (
          <>
            {folderActions.titleActions && (
              <FolderMenu
                folder={open.folder}
                actions={folderActions.titleActions}
                className="size-10 md:size-8"
              />
            )}
            {accessButton}
          </>
        )
      }
      description={contentsLine(subfolders.length, documentCount, uploads && place)}
      actions={
        offersNew && (
          <>
            {uploads && (
              <Button className="hidden max-w-64 md:inline-flex" onClick={openPicker}>
                <Upload />
                <span className="truncate">Upload to {place}</span>
              </Button>
            )}
            {uploads && !empty && (
              <span className="hidden text-xs text-ink-3 md:order-first md:inline">
                or drop files on this page
              </span>
            )}
            <NewMenu actions={newActions} />
          </>
        )
      }
    />
  );
  return (
    <>
      {open && accessManager && open.folder.level === 'manage' ? (
        <WhoHasAccess open={open} me={accessManager} first={folderAccess} onShow={closeDetails}>
          {({ button, strip }) => (
            <>
              {heading(button)}
              {strip}
            </>
          )}
        </WhoHasAccess>
      ) : (
        heading()
      )}
      {notice}
      {levelNote && (
        <div className="px-4 pt-4 sm:px-5">
          <Alert tone="info" title={levelNote} />
        </div>
      )}
      <div className="mx-4 mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 sm:mx-5">
        <FilterField className="max-w-2xl flex-1 basis-72" />
        <OpenInSearch />
      </div>
      <FilterNote />
      {linked === 'unavailable' && (
        <div className="px-4 pt-4 sm:px-5">
          <Alert tone="info" title="This document isn't available. It may have been deleted." />
        </div>
      )}
      {empty ? (
        <EmptyPlace
          filtering={filtering}
          inFolder={open !== undefined}
          place={place}
          upload={uploads && { limits, dragging, pick: openPicker }}
          canMakeFolders={makesFolders}
        />
      ) : (
        <>
          {selecting && (
            <SelectionBar
              count={selection.selected.size}
              box={selection.box}
              onToggleAll={selection.toggleAll}
              onClear={selection.clear}
              pluginActions={
                <PluginListActions
                  entries={listActions.entries}
                  selected={selectedRows}
                  starting={listActions.starting}
                  onStart={(entry) => {
                    listActions.click(entry, selectedRows);
                  }}
                />
              }
              actions={
                <>
                  {/* Tagging needs Edit on every selected document. */}
                  {tagsApply && (
                    <BulkActionGate
                      look={bulkAction(
                        selectedRows.map(({ level }) => level),
                        'edit',
                      )}
                      label={
                        <>
                          Tags <ChevronDown aria-hidden />
                        </>
                      }
                    >
                      <BulkTagPicker
                        selected={selectedRows}
                        busy={bulk.busy}
                        canCreate={canCreateTags}
                        onChange={(change) => {
                          void bulk.apply(change);
                        }}
                        onCreate={(name) => {
                          void bulk.create(name);
                        }}
                      />
                    </BulkActionGate>
                  )}
                  {/* Always on: the dialog says which selected documents are left out. */}
                  {exportApplies && (
                    <Button
                      size="sm"
                      onClick={() => {
                        openExport({
                          scope: 'selection',
                          documentIds: selectedRows.map(({ id }) => id),
                        });
                      }}
                    >
                      <Archive aria-hidden />
                      Export
                    </Button>
                  )}
                </>
              }
            />
          )}
          <div role="table" aria-label="Documents" className="text-sm">
            {!selecting && <TableHead />}
            {dragging && <DropSlot limits={limits} place={place} />}
            <div
              role="rowgroup"
              className={`transition-opacity ${dragging ? 'pointer-events-none opacity-40' : ''}`}
            >
              {subfolders.map(({ folder }) => (
                <FolderRow
                  key={folder.id}
                  folder={folder}
                  actions={folderActions.actionsFor(folder)}
                />
              ))}
              {list.items.map((document) => (
                <DocumentRow
                  // A new key replays the glow on a row that glowed before.
                  key={`${document.id}:${String(fresh[document.id] ?? 0)}`}
                  document={document}
                  fresh={document.id in fresh}
                  open={detailsOpen && document.id === detailsOf?.id}
                  onOpen={openDetails}
                  onFilterBy={filter.choose}
                  onPreview={openViewer}
                  canDownload={canDownload && reaches(document.level, 'download')}
                  unmatched={!matchesFilter(document, filterIds)}
                  onMenu={rowMenu.open}
                  running={listActions.runningOn(document.id) ?? rowMenu.runningOn(document.id)}
                  select={
                    selectable
                      ? {
                          selected: selection.selected.has(document.id),
                          selecting: selection.selecting,
                          onToggle: () => {
                            selection.toggle(document.id);
                          },
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </div>
        </>
      )}
      {list.nextCursor !== null && (
        <ShowMore
          loading={loading}
          failed={moreFailed}
          failedText={whyMoreFailed ?? 'More documents could not be loaded. Try again.'}
          onClick={showMore}
        />
      )}
      {pickerInput}
      {offersNew && <NewMenu actions={newActions} round />}
      {folderActions.dialogs}
      <DocumentPanels
        panels={panels}
        access={access}
        details={{
          tree,
          topLevel,
          newVersions: versions.newVersions,
          onSaved: saved,
          // A document the person can't see any more after changing its access leaves the list.
          onLost: ({ id }) => {
            removed(id);
          },
          onMove: move.move,
        }}
        onTrash={trash.trashOutcome}
        pluginList={pluginList}
      />
      {rowMenu.view}
      {trash.toast}
      {versions.toast}
      {move.toast}
      {bulk.toast}
      {listActions.view}
    </>
  );
}
