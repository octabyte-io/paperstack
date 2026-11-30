'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { TextField } from '@paperstack/ui/components/text-field';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, LoaderCircle, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { Plugin } from '@/plugin-list';
import type { DataChoice } from '@/plugin-steps';
import { RecordsTotal, useDataSize } from './plugin-data-line';

/** What uninstalling always removes, whatever is done with the plugin's data. */
const alwaysRemoved = [
  'Its install and the scopes you approved',
  'Its settings and secrets',
  'Its plugin tokens and job runs',
];

/** The two answers to what becomes of the plugin's data, Keep first. */
const choices: { value: DataChoice; title: string; help: string }[] = [
  {
    value: 'keep',
    title: 'Keep its data',
    help: 'Nothing is lost. Install it again (even a newer version) and it carries on where it stopped. You can delete the data later.',
  },
  {
    value: 'delete',
    title: 'Delete its data',
    help: 'Deletes your organization’s records for good, now. This can’t be undone.',
  },
];

/** The Keep / Delete question, with the name to type when deleting. */
function DataQuestion({
  plugin,
  heading,
  choice,
  onChoose,
  typed,
  onType,
}: {
  plugin: Plugin;
  heading: ReactNode;
  choice: DataChoice;
  onChoose: (choice: DataChoice) => void;
  typed: string;
  onType: (typed: string) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-label font-medium text-ink-2">{heading}</legend>
      {choices.map(({ value, title, help }) => (
        <label
          key={value}
          className={cn(
            'flex cursor-pointer gap-3 rounded-panel border p-3',
            choice !== value && 'border-line bg-surface hover:bg-hover',
            choice === value && value === 'keep' && 'border-accent bg-accent/5',
            choice === value && value === 'delete' && 'border-danger bg-danger/5',
          )}
        >
          <input
            type="radio"
            name="plugin-data"
            className="mt-1 size-4 shrink-0 accent-accent"
            checked={choice === value}
            onChange={() => {
              onChoose(value);
            }}
          />
          <span>
            <span className="block text-sm font-medium">{title}</span>
            <span className="block text-sm text-ink-2">{help}</span>
          </span>
        </label>
      ))}
      {choice === 'delete' && (
        <TextField
          name="confirm-name"
          label={`Type ${plugin.name} to confirm`}
          mono="text"
          compact
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            onType(event.target.value);
          }}
        />
      )}
    </fieldset>
  );
}

/** What becomes of the plugin's data: asked when it has (or may have) data, else said it has none. */
function DataPart({
  plugin,
  choice,
  onChoose,
  typed,
  onType,
}: {
  plugin: Plugin;
  choice: DataChoice;
  onChoose: (choice: DataChoice) => void;
  typed: string;
  onType: (typed: string) => void;
}) {
  const count = useDataSize(plugin.name);
  if (count.kind === 'counting') {
    return (
      <p className="flex items-center gap-1.5 text-sm text-ink-3">
        <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        Counting its data…
      </p>
    );
  }
  if (count.kind === 'counted' && !count.size.hasTables) {
    return (
      <p className="flex gap-2 rounded-panel border border-line bg-surface p-3 text-sm text-ink-2">
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={1.75} />
        This plugin keeps no data of its own, so there is nothing to keep or delete.
      </p>
    );
  }
  return (
    <DataQuestion
      plugin={plugin}
      heading={
        count.kind === 'counted' ? (
          <>
            Its data: <RecordsTotal size={count.size} />
          </>
        ) : (
          'Its data'
        )
      }
      choice={choice}
      onChoose={onChoose}
      typed={typed}
      onType={onType}
    />
  );
}

/**
 * The pop-up for uninstalling `plugin` (ADR 0082): it lists what always goes, then asks to keep
 * its data (picked first) or delete it, which waits for the plugin's exact name to be typed; a
 * plugin that keeps no data is asked nothing. `onUninstall` takes the step with the choice; a
 * refused step stays open with the api's `problem`.
 */
export function UninstallDialog({
  plugin,
  open,
  busy,
  problem,
  onUninstall,
  onCancel,
}: {
  plugin: Plugin;
  open: boolean;
  busy: boolean;
  problem: string | undefined;
  onUninstall: (data: DataChoice) => void;
  onCancel: () => void;
}) {
  const [choice, setChoice] = useState<DataChoice>('keep');
  const [typed, setTyped] = useState('');
  const deleting = choice === 'delete';
  const ready = !deleting || typed === plugin.name;
  return (
    <SheetDialog
      open={open}
      title={`Uninstall ${plugin.displayName}?`}
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant={deleting ? 'danger' : 'primary'}
            disabled={busy || !ready}
            onClick={() => {
              onUninstall(choice);
            }}
          >
            {busy && <LoaderCircle className="animate-spin" />}
            {deleting ? 'Uninstall and delete data' : 'Uninstall'}
          </Button>
        </>
      }
    >
      <div className="mx-4 space-y-4 rounded-panel border border-line bg-surface p-4">
        <section aria-label="Always removed">
          <h3 className="text-label font-medium text-ink-2">Always removed</h3>
          <ul className="mt-1.5 space-y-1 text-sm">
            {alwaysRemoved.map((line) => (
              <li key={line} className="flex gap-2">
                <X aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
                {line}
              </li>
            ))}
          </ul>
        </section>
        <DataPart
          plugin={plugin}
          choice={choice}
          onChoose={setChoice}
          typed={typed}
          onType={setTyped}
        />
        <p className="text-xs text-ink-3">
          Your documents, tags and fields are never changed by this, whichever you pick.
        </p>
        {problem !== undefined && <Alert title="Not uninstalled">{problem}</Alert>}
      </div>
    </SheetDialog>
  );
}
