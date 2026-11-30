'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { Pill } from '@paperstack/ui/components/pill';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { TextField } from '@paperstack/ui/components/text-field';
import { Database, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { installableAgain, type KeptPluginData, type Plugin, type PluginList } from '@/plugin-list';
import { deleteKeptData } from '@/plugin-steps';
import { RecordsTotal } from './plugin-data-line';

/**
 * The pop-up for "Delete data" on `kept`'s Kept row (ADR 0082): deleting is final, so it waits
 * for the plugin's exact name to be typed. A refused delete stays open with the api's reason;
 * `onDeleted` hears of one that went through.
 */
function DeleteKeptDataDialog({
  kept,
  open,
  onDeleted,
  onClose,
}: {
  kept: KeptPluginData | undefined;
  open: boolean;
  onDeleted: (name: string) => void;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const close = () => {
    if (!busy) onClose();
  };
  const remove = () => {
    if (!kept) return;
    setBusy(true);
    setProblem(undefined);
    void deleteKeptData(kept.name).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'failed') {
        setProblem(outcome.problem);
        return;
      }
      onDeleted(kept.name);
      onClose();
    });
  };
  return (
    <SheetDialog
      open={open}
      title={`Delete ${kept?.displayName ?? 'plugin'}’s data?`}
      busy={busy}
      onClose={close}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy || typed !== kept?.name} onClick={remove}>
            {busy && <LoaderCircle className="animate-spin" />}
            Delete data
          </Button>
        </>
      }
    >
      {kept && (
        <div className="mx-4 space-y-3 rounded-panel border border-line bg-surface p-4">
          <p className="text-sm text-ink-2">
            Deletes your organization’s <RecordsTotal size={kept.data} /> for good, now. This can’t
            be undone. Your documents, tags and fields are never changed by this.
          </p>
          <TextField
            name="confirm-name"
            label={`Type ${kept.name} to confirm`}
            mono="text"
            compact
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
          {problem !== undefined && <Alert title="Not deleted">{problem}</Alert>}
        </div>
      )}
    </SheetDialog>
  );
}

/**
 * The "Kept data" box under the plugins (ADR 0082): a Kept row for each plugin uninstalled
 * keeping its data, by name, with the data's size, "Delete data", and "Install again" when the
 * plugin's folder holds one that can be installed now (`onInstallAgain`, which picks the data up).
 * A row shows even when the plugin's folder is gone. Nothing when no data is kept. A delete that
 * went through is passed on to `onDeleted`.
 */
export function KeptData({
  list,
  onInstallAgain,
  onDeleted,
}: {
  list: PluginList;
  onInstallAgain: (plugin: Plugin) => void;
  onDeleted: (name: string) => void;
}) {
  const [deleting, setDeleting] = useState<KeptPluginData>();
  const [asking, setAsking] = useState(false);
  // A fresh pop-up for each delete asked, so nothing typed in the last one is left in it.
  const [askCount, setAskCount] = useState(0);
  if (list.kept.length === 0) return null;
  return (
    <section
      aria-label="Kept data"
      className="mx-4 mt-6 rounded-panel border border-line bg-surface sm:mx-5"
    >
      <h2 className="flex items-center gap-2 border-b border-line px-4 py-2.5 text-sm font-semibold">
        <Database aria-hidden className="size-4 text-ink-3" strokeWidth={1.75} />
        Kept data
      </h2>
      <ul className="divide-y divide-line text-sm">
        {list.kept.map((kept) => {
          const plugin = installableAgain(list, kept);
          return (
            <li
              key={kept.name}
              aria-label={kept.displayName}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium" title={kept.displayName}>
                    {kept.displayName}
                  </span>
                  <Pill tone="accent">Kept</Pill>
                </span>
                <span className="mt-0.5 block text-xs text-ink-2">
                  <RecordsTotal size={kept.data} />
                </span>
              </span>
              <span className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDeleting(kept);
                    setAsking(true);
                    setAskCount((count) => count + 1);
                  }}
                >
                  Delete data
                </Button>
                {plugin && (
                  <Button
                    size="sm"
                    onClick={() => {
                      onInstallAgain(plugin);
                    }}
                  >
                    Install again
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <DeleteKeptDataDialog
        key={askCount}
        kept={deleting}
        open={asking}
        onDeleted={onDeleted}
        onClose={() => {
          setAsking(false);
        }}
      />
    </section>
  );
}
