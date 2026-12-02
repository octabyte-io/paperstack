'use client';

import { AnchoredMenu, type MenuAnchor } from '@paperstack/ui/components/anchored-menu';
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@paperstack/ui/components/dropdown-menu';
import { Toast } from '@paperstack/ui/components/toast';
import {
  Download,
  Eye,
  FolderInput,
  Link2,
  type LucideIcon,
  SquareArrowOutUpRight,
  Tag,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, type ReactNode, useCallback, useState } from 'react';
import { BulkTagPicker } from '@/components/documents/bulk-tag-picker';
import { MoveDocumentDialog } from '@/components/documents/move-document-dialog';
import { trashDocument } from '@/components/documents/move-to-trash';
import { readDocument } from '@/components/documents/read-document';
import { useBulkTagging } from '@/components/documents/use-bulk-tagging';
import { PluginIconChip } from '@/components/plugins/plugin-tile';
import {
  type DocumentPluginUI,
  EntryIcon,
  type PluginUIList,
  usePluginUI,
} from '@/components/plugins/plugin-ui-registry';
import { usePhone } from '@/components/use-phone';
import { copyToClipboard } from '@/clipboard';
import { downloadAddress } from '@/document-download';
import { documentPageAddress, documentPageLink } from '@/document-link';
import type { Document } from '@/document-list';
import type { MoveToTrashOutcome } from '@/document-trash';
import type { Place } from '@/folder-picker';
import type { FolderTree } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import type { RowMenuGroupOn } from '@/plugin-ui';
import { type RowMenuItem, rowMenuGroups, rowMenuLabels } from '@/row-menu';
import type { DocumentAccess } from '@/signed-in';

const itemIcons: Record<RowMenuItem, LucideIcon> = {
  open: SquareArrowOutUpRight,
  preview: Eye,
  download: Download,
  copyLink: Link2,
  tags: Tag,
  move: FolderInput,
  trash: Trash2,
};

/** Opens the row menu of `document` beside `anchor` (the spot right-clicked, its ⋯ or its row). */
export type OpenRowMenu = (document: Document, anchor: MenuAnchor) => void;

/** The row menu on show, or what it led to: the one-document tag picker, or Move to folder…. */
interface Showing {
  id: string;
  anchor: MenuAnchor;
  step: 'menu' | 'tags' | 'move';
}

/** What the row menu does on the Documents page, each for the one document it was opened on. */
interface RowMenuSetup {
  /** The rows listed, so the menu shows each document as it now is. */
  items: readonly Document[];
  /** What the role allows; each document's level takes away from it. */
  access: DocumentAccess;
  tree: FolderTree;
  topLevel: FolderLevel;
  openViewer: (document: Document) => void;
  /** Shows these documents' rows (and panel) as given, after a tag change or a plugin's change call. */
  show: (documents: readonly Document[]) => void;
  /** The details panel's move, with its limited-document warning and Undo. */
  move: (document: Document, to: Place) => Promise<string | undefined>;
  /** The details panel's Move to trash outcome, with its Undo toast. */
  trashOutcome: (document: Document) => (outcome: MoveToTrashOutcome) => void;
  folderMade: () => void;
  /** The page's plugins, whose row-menu items join the menu. */
  pluginList: PluginUIList;
}

/**
 * The row menu of the documents list: `open(document, anchor)` shows that document's menu of core
 * items (see `rowMenuGroups`), a glass menu beside `anchor`, or on phones a bottom sheet with the
 * document's name on top and large tap rows. It always acts on that one document and never touches
 * the selection: Open details opens its document page, Tags… opens the selection bar's tag picker for it alone, Move to folder… the
 * details panel's move in a dialog, Move to trash moves it at once (the usual Undo toast), Copy
 * link copies the address of the list with its panel open. Each plugin's items (see
 * `rowMenuEntries`) sit under its name before Move to trash and run their call on that one
 * document as the details panel's ⋯ menu does: `runningOn(id)` names the one running on a row.
 * Render `view` once.
 */
export function useRowMenu(setup: RowMenuSetup) {
  const { items, access } = setup;
  const router = useRouter();
  const phone = usePhone();
  const [showing, setShowing] = useState<Showing>();
  const [note, setNote] = useState<{ text: string; tone: 'success' | 'error' }>();
  const document = showing && items.find(({ id }) => id === showing.id);
  const plugins = usePluginUI({
    openId: undefined,
    // A change call may have changed the document: its row (and panel) show it as read again.
    onChanged: ({ id }) => {
      void readDocument(id).then(({ document: read }) => {
        if (read) setup.show([read]);
      });
    },
    shared: setup.pluginList,
    // The row menu shows no sandboxed section: the details panel notes one that goes.
    notingGone: false,
  });
  const tagging = useBulkTagging({
    selected: document ? [document] : [],
    show: setup.show,
    // The row menu never changes the selection.
    drop: () => undefined,
  });
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);
  const close = () => {
    setShowing(undefined);
  };
  const open: OpenRowMenu = (opened, anchor) => {
    setShowing({ id: opened.id, anchor, step: 'menu' });
  };

  const act = (item: RowMenuItem, on: Document, shown: Showing) => {
    if (item === 'tags' || item === 'move') {
      setShowing({ ...shown, step: item });
      return;
    }
    close();
    if (item === 'open') router.push(documentPageAddress(on.id));
    else if (item === 'preview') setup.openViewer(on);
    else if (item === 'copyLink')
      void copyToClipboard(documentPageLink(window.location.href, on.id)).then((copied) => {
        setNote(
          copied
            ? { text: 'Link copied', tone: 'success' }
            : { text: "The link couldn't be copied.", tone: 'error' },
        );
      });
    else if (item === 'trash') void trashDocument(on.id).then(setup.trashOutcome(on));
  };

  const view = (
    <>
      {document && showing.step === 'menu' && (
        <AnchoredMenu
          open
          anchor={showing.anchor}
          label={document.title}
          sheet={phone}
          onClose={() => {
            // Picking Tags… or Move to folder… closes the menu but goes on to its next step.
            setShowing((last) => (last?.step === 'menu' ? undefined : last));
          }}
        >
          {menuParts(
            rowMenuGroups(access, document.level).map((group) => ({
              key: group.join(),
              part: group.map((item) => (
                <RowMenuEntry
                  key={item}
                  item={item}
                  document={document}
                  large={phone}
                  onClick={() => {
                    act(item, document, showing);
                  }}
                />
              )),
            })),
            plugins
              .rowMenu(document)
              .map((group) => (
                <PluginGroup
                  key={group.plugin.name}
                  group={group}
                  ui={plugins}
                  document={document}
                  large={phone}
                  onPick={close}
                />
              )),
          )}
        </AnchoredMenu>
      )}
      {document && showing.step === 'tags' && (
        <BulkTagPicker
          selected={[document]}
          busy={tagging.busy}
          canCreate={access.canCreateTags}
          opened={{ anchor: showing.anchor, onClose: close }}
          onChange={(change) => {
            void tagging.apply(change);
          }}
          onCreate={(name) => {
            void tagging.create(name);
          }}
        />
      )}
      {document && showing.step === 'move' && (
        <MoveDocumentDialog
          document={document}
          tree={setup.tree}
          topLevel={setup.topLevel}
          seesEverything={access.seesEverything ?? false}
          move={setup.move}
          folderMade={setup.folderMade}
          onClose={close}
        />
      )}
      {plugins.view}
      {tagging.toast}
      {note && (
        <Toast key={note.text} tone={note.tone} onClose={closeNote}>
          {note.text}
        </Toast>
      )}
    </>
  );
  return { open, view, runningOn: plugins.runningOn };
}

/** A part of the row menu: a group of core items, or one plugin's items. */
interface MenuPart {
  key: string;
  part: ReactNode;
}

/**
 * The menu's parts with separators between: the core groups, and the plugins' groups together as
 * one part before Move to trash (each plugin's heading sets its items apart).
 */
function menuParts(core: MenuPart[], plugins: ReactNode[]) {
  const block = plugins.length > 0 ? [{ key: 'plugins', part: plugins }] : [];
  const trashAt = core.findIndex(({ key }) => key === 'trash');
  const parts =
    trashAt === -1
      ? [...core, ...block]
      : [...core.slice(0, trashAt), ...block, ...core.slice(trashAt)];
  return parts.map(({ key, part }, index) => (
    <Fragment key={key}>
      {index > 0 && <DropdownMenuSeparator />}
      {part}
    </Fragment>
  ));
}

/**
 * One plugin's items in the row menu, under a small heading with its name and icon tile; greyed
 * out while any plugin call runs, with a spinner on the one running.
 */
function PluginGroup({
  group: { plugin, entries },
  ui,
  document,
  large,
  onPick,
}: {
  group: RowMenuGroupOn;
  ui: DocumentPluginUI;
  document: Document;
  large: boolean;
  onPick: () => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel data-plugin-heading className="flex items-center gap-2">
        <PluginIconChip />
        {plugin.displayName}
      </DropdownMenuLabel>
      {entries.map((entry) => (
        <DropdownMenuItem
          key={entry.button.key}
          disabled={ui.busy}
          className={large ? 'py-3 text-base' : undefined}
          onClick={() => {
            onPick();
            ui.click(entry, document);
          }}
        >
          <EntryIcon entry={entry} running={ui.isRunning(entry, document)} />
          {entry.button.label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuGroup>
  );
}

/** One item of the row menu: Download is a plain browser download link; Move to trash is red. */
function RowMenuEntry({
  item,
  document,
  large,
  onClick,
}: {
  item: RowMenuItem;
  document: Document;
  large: boolean;
  onClick: () => void;
}) {
  const Icon = itemIcons[item];
  return (
    <DropdownMenuItem
      danger={item === 'trash'}
      className={large ? 'py-3 text-base' : undefined}
      {...(item === 'download'
        ? { render: <a href={downloadAddress(document.id)} download /> }
        : { onClick })}
    >
      <Icon aria-hidden strokeWidth={1.75} />
      {rowMenuLabels[item]}
    </DropdownMenuItem>
  );
}
