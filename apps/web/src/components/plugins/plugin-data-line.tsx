'use client';

import { ChevronDown, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import { formatNumber } from '@/number-format';

type PluginDataSize = components['schemas']['PluginDataSize'];

/** What the count is: loading, had, or not to be had. */
type Count = { kind: 'counting' } | { kind: 'counted'; size: PluginDataSize } | { kind: 'failed' };

/** The line that says why there is no size on PaperStack Cloud. */
const cloudSizeNote =
  'Size isn’t shown on PaperStack Cloud: this plugin’s tables are shared with other organizations, so only your records are counted.';

/** A size in MB as the line shows it: one decimal, and "under 0.1 MB" for less. */
const mbOf = (mb: number) =>
  mb < 0.1
    ? 'under 0.1 MB'
    : `${formatNumber(mb, { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`;

/** " · 2.1 MB" when the size is given, nothing when it isn't (PaperStack Cloud). */
function SizePart({ sizeMb }: { sizeMb: number | null }) {
  return sizeMb === null ? null : <span className="text-ink-3"> · {mbOf(sizeMb)}</span>;
}

/**
 * Asks for plugin `name`'s data size once shown, through the shared browser-side client; key the
 * line by `name` so another plugin starts from "Counting…" again.
 */
export function useDataSize(name: string): Count {
  const [count, setCount] = useState<Count>({ kind: 'counting' });
  useEffect(() => {
    let current = true;
    void createApiClient()
      .GET('/api/v1/plugins/{name}/data', { params: { path: { name } } })
      .then(({ data }): Count => (data ? { kind: 'counted', size: data } : { kind: 'failed' }))
      .catch((): Count => ({ kind: 'failed' }))
      .then((had) => {
        if (current) setCount(had);
      });
    return () => {
      current = false;
    };
  }, [name]);
  return count;
}

/** The per-table lines under "What's counted", with where the numbers come from. */
function CountedTables({ size }: { size: PluginDataSize }) {
  return (
    <span className="mt-1 block w-64 max-w-full rounded-ctl bg-surface-2 p-2 text-left text-xs">
      <ul className="space-y-1">
        {size.tables.map((table) => (
          <li key={table.name} className="flex justify-between gap-3">
            <span className="text-ink-2">{table.label}</span>
            <span className="tabular-nums">
              {formatNumber(table.records)}
              <SizePart sizeMb={table.sizeMb} />
            </span>
          </li>
        ))}
      </ul>
      <span className="block pt-1 text-ink-3">
        Counted just now, for your organization only.
        {size.sizeMb === null && <> {cloudSizeNote}</>}
      </span>
    </span>
  );
}

/** The organization's records in all of a plugin's tables, with their size when given. */
export function RecordsTotal({ size }: { size: PluginDataSize }) {
  return (
    <>
      {formatNumber(size.records)} {size.records === 1 ? 'record' : 'records'}
      <SizePart sizeMb={size.sizeMb} />
    </>
  );
}

/** The counted line: the total records, the size when given, and the per-table lines behind a link. */
function CountedLine({ size }: { size: PluginDataSize }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span data-testid="plugin-data">
        <RecordsTotal size={size} />
      </span>
      <button
        type="button"
        onClick={() => {
          setOpen((was) => !was);
        }}
        aria-expanded={open}
        className="inline-flex items-center gap-0.5 text-xs text-accent hover:underline"
      >
        What’s counted
        <ChevronDown
          aria-hidden
          className={`size-3 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && <CountedTables size={size} />}
    </span>
  );
}

/**
 * The value of the "Data it keeps" fact on a plugin's details: counted afresh after the details
 * show ("Counting…"), then the organization's records in all the plugin's tables, with their size
 * in MB on a self-hosted install, and "What's counted" opening the per-table lines. A plugin with
 * no tables keeps no data; one with only empty tables has no records yet.
 */
export function PluginDataLine({ name }: { name: string }) {
  const count = useDataSize(name);
  if (count.kind === 'counting') {
    return (
      <span className="inline-flex items-center gap-1.5 text-ink-3">
        <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        Counting…
      </span>
    );
  }
  if (count.kind === 'failed')
    return <span className="text-ink-3">Couldn’t count it just now</span>;
  const { size } = count;
  if (!size.hasTables) {
    return (
      <span data-testid="plugin-data" className="text-ink-3">
        None, this plugin keeps no data
      </span>
    );
  }
  if (size.records === 0) {
    return (
      <span data-testid="plugin-data" className="text-ink-3">
        No records yet
      </span>
    );
  }
  return <CountedLine size={size} />;
}
