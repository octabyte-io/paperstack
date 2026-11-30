'use client';

import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { DropdownMenuItem } from '@paperstack/ui/components/dropdown-menu';
import { Toast } from '@paperstack/ui/components/toast';
import { LoaderCircle } from 'lucide-react';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { pluginIcons } from '@/components/plugins/plugin-icons';
import type { Document } from '@/document-list';
import { createApiClient } from '@/lib/api/client';
import {
  type ButtonOn,
  type ButtonPoint,
  callOutcome,
  type CallOutcome,
  factEntries,
  pointEntries,
  type PluginUI,
  rowMenuEntries,
  sectionEntries,
  tabEntries,
} from '@/plugin-ui';

// The document page's plugin UI registry (ADR 0101, ADR 0102): it knows the extension points,
// reads what the api lists for the person (`plugin-ui`) when a document opens and when the tab
// gets focus back, and works out per document what shows. The core page never waits for it:
// until it has an answer, there are simply no plugin entries.

/** A plugin button's click on one document, waiting for its `confirm` answer or running. */
interface Click {
  entry: ButtonOn;
  document: Document;
}

/** The plugins the person sees entries of, read from the api; none when it can't say. */
async function readPluginUI(): Promise<PluginUI[] | undefined> {
  try {
    const { data } = await createApiClient().GET('/api/v1/plugin-ui');
    return data?.plugins;
  } catch {
    return undefined;
  }
}

/**
 * Asks the api to run `plugin`'s call `call` on the document `documentId` (none for a settings
 * call) with `input` (none for a button), turning its answer, status and body, into what it came to with `toOutcome`.
 */
export function askPluginCall<Outcome>(
  {
    plugin,
    call,
    documentId,
    input,
  }: { plugin: Pick<PluginUI, 'name'>; call: string; documentId?: string; input?: unknown },
  toOutcome: (status: number, body: unknown) => Outcome,
): Promise<Outcome> {
  // A settings call goes with no document id (ADR 0109).
  const body = {
    ...(documentId !== undefined && { documentId }),
    ...(input !== undefined && { input }),
  };
  return runApiAction(
    (api) =>
      api.POST('/api/v1/plugin-calls/{plugin}/{call}', {
        params: { path: { plugin: plugin.name, call } },
        // The input's recursive JSON type (`RunPluginCallInput`) is more than the typed client's
        // body check can follow.
        body: body as never,
      }),
    toOutcome,
  );
}

/** Runs `entry`'s call on `document`: what it came to. */
const runCall = ({ entry, document }: Click): Promise<CallOutcome> =>
  askPluginCall(
    { plugin: entry.plugin, call: entry.button.call, documentId: document.id },
    (status, answer) => callOutcome(entry.plugin, status, answer),
  );

/**
 * The plugins the person sees entries of, as the api lists them (`plugin-ui`): read each time
 * `readFor` changes to something other than `undefined`, and (unless not `listening`) whenever the
 * tab gets the focus back (`reread` reads at once). `drop` takes a plugin turned off meanwhile
 * out at once, and no read made before brings it back. `gone` is the newest plugin whose sandboxed
 * section a read took away, to note it was turned off.
 */
export function usePluginUIList(readFor: unknown, listening = true) {
  const [plugins, setPlugins] = useState<PluginUI[]>([]);
  // What shows now, to tell which sandboxed sections a newer read takes away.
  const shown = useRef<PluginUI[]>([]);
  const [gone, setGone] = useState<{ id: number; plugin: PluginUI }>();
  const reads = useRef(0);

  const show = useCallback((next: PluginUI[]) => {
    shown.current = next;
    setPlugins(next);
  }, []);

  const read = useCallback(async () => {
    reads.current += 1;
    const mine = reads.current;
    const read = await readPluginUI();
    // Only the newest read counts, so a slow one never brings back a plugin turned off since.
    if (!read || mine !== reads.current) return;
    // A sandboxed section whose plugin the read no longer lists goes with the turned-off note.
    const left = shown.current.find(
      (plugin) =>
        plugin.frame !== null &&
        plugin.sections.length > 0 &&
        !read.some((each) => each.name === plugin.name),
    );
    show(read);
    if (left) setGone({ id: Date.now(), plugin: left });
  }, [show]);

  useEffect(() => {
    if (readFor !== undefined) void read();
  }, [readFor, read]);

  useEffect(() => {
    if (!listening) return;
    const again = () => {
      void read();
    };
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('focus', again);
    };
  }, [read, listening]);

  const drop = useCallback(
    (name: string) => {
      // A newer read can't bring it back meanwhile.
      reads.current += 1;
      show(shown.current.filter((plugin) => plugin.name !== name));
    },
    [show],
  );

  return { plugins, drop, reread: read, gone };
}

/** The plugins the person sees entries of, as {@link usePluginUIList} gives them. */
export type PluginUIList = ReturnType<typeof usePluginUIList>;

/**
 * The plugin UI of the document page while document `openId` is open: `entries` at a point for a
 * document (none in the trash, given `inTrash`), `click` to run one (asking its `confirm` question
 * first), `running` for the one whose call runs, and `view`, the question and the toast to render.
 * A change call that answered is followed by `onChanged` with the document, to show it afresh.
 * With `shared`, the page's own {@link usePluginUIList}, it reads nothing itself. Unless not
 * `notingGone` (where no sandboxed section shows), it notes a sandboxed section's plugin a read
 * took away as turned off.
 */
export function usePluginUI({
  openId,
  onChanged,
  shared,
  notingGone = true,
}: {
  openId: string | undefined;
  onChanged: (document: Document) => void;
  shared?: PluginUIList | undefined;
  notingGone?: boolean;
}) {
  const own = usePluginUIList(shared ? undefined : openId, !shared);
  const { plugins, drop, reread, gone } = shared ?? own;
  const [asking, setAsking] = useState<Click>();
  const [running, setRunning] = useState<Click>();
  const [toast, setToast] = useState<{ id: number; outcome: CallOutcome }>();
  const offNote = (plugin: PluginUI) => ({
    kind: 'off' as const,
    text: `${plugin.displayName} was turned off`,
  });
  // The note for a sandboxed section a read took away, until it is closed.
  const [closedGone, setClosedGone] = useState<number>();
  const goneNote = notingGone && gone && gone.id !== closedGone ? gone : undefined;
  // The page's newest `onChanged`, so what sections are given stays the same between renders.
  const changed = useRef(onChanged);
  useEffect(() => {
    changed.current = onChanged;
  });
  const refresh = useCallback((document: Document) => {
    changed.current(document);
  }, []);

  const run = (click: Click) => {
    setRunning(click);
    void runCall(click).then((outcome) => {
      setRunning(undefined);
      setAsking(undefined);
      setToast({ id: Date.now(), outcome });
      if (outcome.kind === 'off') drop(click.entry.plugin.name);
      if (outcome.kind === 'answered' && click.entry.button.kind === 'change')
        onChanged(click.document);
    });
  };

  const click = (entry: ButtonOn, document: Document) => {
    if (running) return;
    if (entry.button.confirm === null) run({ entry, document });
    else setAsking({ entry, document });
  };

  const closeToast = useCallback(() => {
    setToast(undefined);
  }, []);

  const view = (
    <>
      <ConfirmDialog
        open={asking !== undefined}
        question={asking?.entry.button.confirm ?? ''}
        confirmLabel={asking?.entry.button.label ?? ''}
        busy={asking !== undefined && running === asking}
        onConfirm={() => {
          if (asking) run(asking);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      />
      {toast && (
        <Toast
          key={toast.id}
          tone={toast.outcome.kind === 'answered' ? 'success' : 'error'}
          onClose={closeToast}
        >
          {toast.outcome.text}
        </Toast>
      )}
      {goneNote && (
        <Toast
          key={`gone/${String(goneNote.id)}`}
          tone="error"
          onClose={() => {
            setClosedGone(goneNote.id);
          }}
        >
          {offNote(goneNote.plugin).text}
        </Toast>
      )}
    </>
  );

  return {
    entries: (document: Document, point: ButtonPoint, inTrash: boolean) =>
      pointEntries(plugins, document, point, inTrash),
    /** The plugin sections `document` shows (none in the trash, given `inTrash`). */
    sections: (document: Document, inTrash: boolean) => sectionEntries(plugins, document, inTrash),
    /** The plugin fact lines `document` shows (none in the trash, given `inTrash`), in their order. */
    facts: (document: Document, inTrash: boolean) => factEntries(plugins, document, inTrash),
    /** The plugin tabs `document` shows (none in the trash, given `inTrash`), in their order. */
    tabs: (document: Document, inTrash: boolean) => tabEntries(plugins, document, inTrash),
    /** Takes a plugin's entries off the page once a call says it was turned off (`409`). */
    turnedOff: drop,
    /** Takes `plugin`'s entries off the page at once, with the note that it was turned off. */
    turnedOffNoted: (plugin: PluginUI) => {
      drop(plugin.name);
      setToast({ id: Date.now(), outcome: offNote(plugin) });
    },
    /** Reads `plugin-ui` again, as when the tab gets focus back. */
    reread,
    /** The plugins' row-menu items `document` shows, under each plugin's name. */
    rowMenu: (document: Document) => rowMenuEntries(plugins, document),
    /** Shows `document` afresh, as after a change call: a section's `refresh()`. */
    refresh,
    click,
    /** Whether `entry`'s call runs now on `document`. */
    isRunning: (entry: ButtonOn, document: Document) =>
      running?.document.id === document.id &&
      running.entry.plugin.name === entry.plugin.name &&
      running.entry.button.key === entry.button.key,
    busy: running !== undefined,
    /** The label of the item whose call runs now on document `id`, if any. */
    runningOn: (id: string) =>
      running?.document.id === id ? running.entry.button.label : undefined,
    view,
  };
}

/** The plugin UI of the document page, as {@link usePluginUI} gives it. */
export type DocumentPluginUI = ReturnType<typeof usePluginUI>;

/** One plugin button's icon: a spinner while its call runs. */
export function EntryIcon({ entry, running }: { entry: ButtonOn; running: boolean }) {
  const Icon = running ? LoaderCircle : pluginIcons[entry.button.icon];
  return <Icon aria-hidden className={running ? 'animate-spin' : undefined} strokeWidth={1.75} />;
}

/**
 * The plugins' toolbar buttons on `document`: plain icons named by their label in the details
 * panel's header, or labelled buttons (icons only on a phone) in the viewer's top bar (`labelled`).
 * Drawn by the app, with no plugin mark; greyed out while any plugin call runs.
 */
export function PluginToolbar({
  ui,
  document,
  inTrash = false,
  labelled = false,
}: {
  ui: DocumentPluginUI;
  document: Document;
  inTrash?: boolean;
  labelled?: boolean;
}) {
  return ui.entries(document, 'toolbar', inTrash).map((entry) => {
    const running = ui.isRunning(entry, document);
    const { label } = entry.button;
    return (
      <Button
        key={`${entry.plugin.name}/${entry.button.key}`}
        variant="ghost"
        size={labelled ? undefined : 'icon'}
        aria-label={labelled ? undefined : label}
        title={label}
        disabled={ui.busy}
        className={labelled ? 'max-sm:size-10 max-sm:px-0' : undefined}
        onClick={() => {
          ui.click(entry, document);
        }}
      >
        <EntryIcon entry={entry} running={running} />
        {labelled && <span className="max-sm:sr-only">{label}</span>}
      </Button>
    );
  });
}

/**
 * The plugins' action items on `document`, for the details panel's ⋯ menu: each its icon and label
 * with the plugin's name in small grey text on its right; greyed out while any plugin call runs,
 * with a spinner on the one running. None in the trash (`inTrash`) or where the rules hide them.
 */
export function pluginMenuItems(
  ui: DocumentPluginUI,
  document: Document,
  inTrash: boolean,
): ReactElement[] {
  return ui.entries(document, 'actions', inTrash).map((entry) => (
    <DropdownMenuItem
      key={`${entry.plugin.name}/${entry.button.key}`}
      disabled={ui.busy}
      onClick={() => {
        ui.click(entry, document);
      }}
    >
      <EntryIcon entry={entry} running={ui.isRunning(entry, document)} />
      <span className="flex-1">{entry.button.label}</span>
      <span className="pl-3 text-xs text-ink-3">{entry.plugin.displayName}</span>
    </DropdownMenuItem>
  ));
}
