'use client';

import { useRouter } from 'next/navigation';
import { type ComponentProps, useCallback, useEffect, useState } from 'react';
import { type DetailsTab, DocumentDetails } from '@/components/documents/document-details';
import { DocumentViewer } from '@/components/documents/document-viewer';
import { MoveToTrash } from '@/components/documents/move-to-trash';
import { readDocument } from '@/components/documents/read-document';
import { useDocumentViewer } from '@/components/documents/use-document-viewer';
import { useViewerSteps, ViewerStepButtons } from '@/components/documents/viewer-steps';
import { PluginFacts } from '@/components/plugins/plugin-facts';
import { PluginSections } from '@/components/plugins/plugin-sections';
import { PluginTabBody } from '@/components/plugins/plugin-tab';
import {
  PluginToolbar,
  pluginMenuItems,
  type PluginUIList,
  usePluginUI,
} from '@/components/plugins/plugin-ui-registry';
import { showPanelAddress } from '@/document-link';
import { type Document, detailsAfterSave } from '@/document-list';
import type { MoveToTrashOutcome } from '@/document-trash';
import { documentAccessAt } from '@/levels';
import type { SectionOn } from '@/plugin-ui';
import type { DocumentAccess } from '@/signed-in';
import type { Version } from '@/version-history';

/** A link a list's page opened on, whose details panel (and viewer) opens at once. */
export interface PanelLink {
  /** The document a link opens the panel of, or `'unavailable'` when the api has none for that link. */
  linked?: Document | 'unavailable' | undefined;
  /** Whether the link also opens the linked document's viewer (`&preview`). */
  linkedPreview?: boolean;
  /** The older version a preview link opens, as it writes its number (`&preview=<number>`). */
  linkedVersion?: string | undefined;
}

/**
 * A list's details panel and viewer: which document the floating details panel shows (in the
 * address as `?document=<id>`, replaced in place) and the viewer over it (`&preview`, or
 * `&preview=<number>` for an older version). `linked` is the document a link opened the page on,
 * whose panel opens at once (its viewer too with `linkedPreview`, at the older version
 * `linkedVersion` when it names one), or `'unavailable'` when the api has none for that link, which
 * leaves the address. A link to another document followed while the list shows opens its panel too.
 * On desktop the viewer's previous/next step through the loaded rows `items`, asking `showMore`
 * at the end while there are `more`.
 */
export function useDocumentPanels({
  linked,
  linkedPreview = false,
  linkedVersion,
  items,
  more,
  loading,
  showMore,
}: PanelLink & {
  items: readonly Document[];
  more: boolean;
  loading: boolean;
  showMore: () => void;
}) {
  const opensLinked = linked !== undefined && linked !== 'unavailable';
  const [detailsOf, setDetailsOf] = useState(opensLinked ? linked : undefined);
  const [detailsOpen, setDetailsOpen] = useState(opensLinked);
  /** Shows `document` on the details panel, opening it. */
  const showDetails = useCallback((document: Document) => {
    setDetailsOf(document);
    setDetailsOpen(true);
  }, []);
  const linkedId = opensLinked ? linked.id : linked;
  const [shownLinked, setShownLinked] = useState(linkedId);
  if (linkedId !== shownLinked) {
    setShownLinked(linkedId);
    if (opensLinked) showDetails(linked);
  }
  /** Opens the details panel of `document`, its address following. */
  const openDetails = useCallback(
    (document: Document) => {
      showDetails(document);
      showPanelAddress(window, document.id);
    },
    [showDetails],
  );
  const closeDetails = useCallback(() => {
    setDetailsOpen(false);
    showPanelAddress(window, undefined);
  }, []);
  const viewer = useDocumentViewer(
    opensLinked && linkedPreview ? linked : undefined,
    linkedVersion,
  );
  const { openViewer: showInViewer, showSaved: showSavedInViewer } = viewer;
  /**
   * Shows `document` (at its `older` version, if given) in the viewer, its details following: from
   * a row, the details panel, previous/next, or a version picked in the Versions tab (switching the
   * open viewer in place when picked from its Info).
   */
  const openViewer = useCallback(
    (document: Document, older?: Version) => {
      showDetails(document);
      showInViewer(document, older);
    },
    [showDetails, showInViewer],
  );
  const steps = useViewerSteps({
    viewing: viewer.viewing,
    items,
    more,
    loading,
    showMore,
    step: openViewer,
  });
  /** Shows a saved change of `document` on the panel and in the viewer, when they show it. */
  const showSaved = useCallback(
    (document: Document) => {
      setDetailsOf((open) => detailsAfterSave(open, document));
      showSavedInViewer(document);
    },
    [showSavedInViewer],
  );
  const [tab, setTab] = useState<DetailsTab>('details');
  useEffect(() => {
    if (linked === 'unavailable') showPanelAddress(window, undefined);
  }, [linked]);
  return {
    detailsOf,
    detailsOpen,
    openDetails,
    closeDetails,
    openViewer,
    showSaved,
    viewer,
    steps,
    tab,
    setTab,
  };
}

/** What the details panel may do and where its changes go, the same over the page and the viewer. */
type DetailsSetup = Omit<
  ComponentProps<typeof DocumentDetails>,
  | 'document'
  | 'open'
  | 'onClose'
  | 'onPreview'
  | 'layer'
  | 'onPreviewVersion'
  | 'tab'
  | 'onTabChange'
  | 'bottom'
  | 'onFolderMade'
  | 'pluginButtons'
  | 'pluginActions'
  | 'onTrash'
  | 'pluginSections'
  | 'pluginFacts'
  | 'pluginTabs'
  | keyof DocumentAccess
>;

/**
 * The floating viewer and details panel of `panels`, offering what `access` (the role) and the
 * shown document's `level` both allow; anyone who sees a document previews it. The panel
 * floats over the page, with Move to trash under its details for someone who may (`onTrash`
 * hears what came of it), or, from the
 * viewer's Info, over the viewer, where the file is already open and the document stays in view,
 * so it offers no Preview of the document and no Move to trash; its Versions tab's Preview
 * switches the viewer to that version. A folder made from the panel's move shows at once; a
 * document the person can't see any more after changing its access leaves the viewer and panel.
 */
/** The document the panels show, in the viewer or the open details panel; none when closed. */
export const shownIdOf = ({
  viewer,
  detailsOpen,
  detailsOf,
}: ReturnType<typeof useDocumentPanels>): string | undefined =>
  viewer.viewing?.id ?? (detailsOpen ? detailsOf?.id : undefined);

export function DocumentPanels({
  panels,
  access,
  details,
  onTrash,
  pluginList,
}: {
  panels: ReturnType<typeof useDocumentPanels>;
  access: DocumentAccess;
  details: DetailsSetup;
  onTrash: (document: Document) => (outcome: MoveToTrashOutcome) => void;
  /** The page's own read of the plugins, when it has one (see `usePluginUI`'s `shared`). */
  pluginList?: PluginUIList | undefined;
}) {
  const router = useRouter();
  const { viewer, detailsOf } = panels;
  const { canDelete, person, ...may } = detailsOf
    ? documentAccessAt(access, detailsOf.level)
    : access;
  const shownId = shownIdOf(panels);
  // A document moved to the trash from the panel shows no plugin entries while the panel goes.
  const [trashedId, setTrashedId] = useState<string>();
  const [wasOpen, setWasOpen] = useState(panels.detailsOpen);
  if (panels.detailsOpen !== wasOpen) {
    setWasOpen(panels.detailsOpen);
    // Opened again, say after Undo: it is back in use.
    if (panels.detailsOpen) setTrashedId(undefined);
  }
  const plugins = usePluginUI({
    openId: shownId,
    shared: pluginList,
    // A change call may have changed the document: the page and the document are read again.
    onChanged: (document) => {
      router.refresh();
      void readDocument(document.id).then(({ document: read }) => {
        if (read) details.onSaved(read);
      });
    },
  });
  const pluginButtons = (document: Document | undefined, labelled = false) =>
    document && (
      <PluginToolbar
        ui={plugins}
        document={document}
        inTrash={document.id === trashedId}
        labelled={labelled}
      />
    );
  /** Hears what came of moving the open document to the trash, for someone who may. */
  const trashed =
    canDelete && detailsOf
      ? (outcome: MoveToTrashOutcome) => {
          if (outcome.kind === 'trashed') setTrashedId(detailsOf.id);
          onTrash(detailsOf)(outcome);
        }
      : undefined;
  const shared = {
    ...may,
    ...details,
    onFolderMade: () => {
      router.refresh();
    },
    // A document the person can't see any more leaves its list, panel and viewer; the counts follow.
    onLost: (document: Document) => {
      details.onLost?.(document);
      viewer.closeViewer();
      panels.closeDetails();
      router.refresh();
    },
    document: panels.detailsOf,
    onPreviewVersion: panels.openViewer,
    tab: panels.tab,
    onTabChange: panels.setTab,
    pluginButtons: pluginButtons(detailsOf),
    pluginActions: detailsOf ? pluginMenuItems(plugins, detailsOf, detailsOf.id === trashedId) : [],
    pluginSections: detailsOf && person && (
      <PluginSections
        ui={plugins}
        document={detailsOf}
        person={person}
        inTrash={detailsOf.id === trashedId}
      />
    ),
    // Fact lines and tabs only read: they show from `documents.view`.
    pluginFacts: detailsOf && person?.can.includes('documents.view') && (
      <PluginFacts ui={plugins} document={detailsOf} inTrash={detailsOf.id === trashedId} />
    ),
    pluginTabs:
      detailsOf && person?.can.includes('documents.view')
        ? {
            entries: plugins.tabs(detailsOf, detailsOf.id === trashedId),
            body: (entry: SectionOn, off: boolean) => (
              <PluginTabBody
                ui={plugins}
                entry={entry}
                document={detailsOf}
                person={person}
                off={off}
              />
            ),
          }
        : undefined,
  };
  return (
    <>
      <DocumentViewer
        document={viewer.viewing}
        older={viewer.older}
        open={viewer.viewing !== undefined}
        onClose={viewer.closeViewer}
        canDownload={access.canDownload}
        actions={
          <>
            {pluginButtons(viewer.viewing, true)}
            <ViewerStepButtons {...panels.steps} />
          </>
        }
        info={{
          open: viewer.info,
          onToggle: viewer.toggleInfo,
          panel: (
            <DocumentDetails
              {...shared}
              open={viewer.info}
              onClose={viewer.closeInfo}
              layer="viewer"
            />
          ),
        }}
      />
      <DocumentDetails
        {...shared}
        // The viewer covers the list; its details show again once it closes.
        open={panels.detailsOpen && viewer.viewing === undefined}
        onClose={panels.closeDetails}
        onPreview={panels.openViewer}
        layer="page"
        onTrash={trashed}
        bottom={
          trashed &&
          detailsOf && (
            <MoveToTrash key={detailsOf.id} documentId={detailsOf.id} onOutcome={trashed} />
          )
        }
      />
      {plugins.view}
    </>
  );
}
