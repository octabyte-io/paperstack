'use client';

import { Button, buttonVariants } from '@paperstack/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { useMediaQuery } from '@/components/use-media-query';
import { pluginIcons } from '@/components/plugins/plugin-icons';
import { PluginIconChip } from '@/components/plugins/plugin-tile';
import type { Document } from '@/document-list';
import { type ListActionLook, type ListActionOn, listActionLook } from '@/plugin-list-actions';

/** How many plugin list actions show as buttons on a wide screen; the rest go under "More ▾". */
const buttonsWide = 2;

/** A list action as the selection gates it. */
interface Gated {
  entry: ListActionOn;
  look: Exclude<ListActionLook, { shows: 'hidden' }>;
}

/** The action's icon in its small tile, or a spinner while its start request is out. */
function ActionTile({ entry, busy }: { entry: ListActionOn; busy: boolean }) {
  return (
    <PluginIconChip Icon={busy ? LoaderCircle : pluginIcons[entry.action.icon]} spinning={busy} />
  );
}

/** "3 of 4" beside a greyed-out action's label, when only some selected documents allow it. */
function ShortCount({ look }: { look: Gated['look'] }) {
  return look.shows === 'disabled' && look.count !== undefined ? (
    <>
      {' '}
      <span className="text-xs text-ink-2 tabular-nums">{look.count}</span>
    </>
  ) : null;
}

/**
 * The plugins' list actions in the selection bar, after the Move/Delete slot (ADR 0110): each
 * with its icon tile, the first two as buttons from `sm` up and the rest under one "More ▾" (all
 * of them on a phone). Each shows as the `selected` documents allow it: hidden when none does,
 * greyed out with "3 of 4" and why on hover when only some do, or past 1,000 documents. All are
 * greyed out while a start request is out (`starting`), with a spinner on that one.
 */
export function PluginListActions({
  entries,
  selected,
  starting,
  onStart,
}: {
  entries: readonly ListActionOn[];
  selected: readonly Document[];
  /** The `<plugin>/<action>` whose start request is out, if any. */
  starting: string | undefined;
  onStart: (entry: ListActionOn) => void;
}) {
  const phone = useMediaQuery('(width < 40rem)');
  const gated = entries.flatMap((entry): Gated[] => {
    const look = listActionLook(entry, selected);
    return look.shows === 'hidden' ? [] : [{ entry, look }];
  });
  const shown = phone ? [] : gated.slice(0, buttonsWide);
  const more = gated.slice(shown.length);
  const keyOf = ({ entry }: Gated) => `${entry.plugin.name}/${entry.action.key}`;
  return (
    <div data-plugin-actions className="flex items-center gap-2">
      {shown.map((each) => {
        const { look, entry } = each;
        const disabled = look.shows === 'disabled';
        return (
          <Button
            key={keyOf(each)}
            size="sm"
            disabled={disabled || starting !== undefined}
            focusableWhenDisabled
            title={disabled ? look.note : undefined}
            onClick={() => {
              onStart(entry);
            }}
          >
            <ActionTile entry={entry} busy={starting === keyOf(each)} />
            {entry.action.label}
            <ShortCount look={look} />
          </Button>
        );
      })}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonVariants({ size: 'sm' })}
            disabled={starting !== undefined}
          >
            More
            <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {more.map((each) => {
              const { look, entry } = each;
              const disabled = look.shows === 'disabled';
              return (
                <DropdownMenuItem
                  key={keyOf(each)}
                  disabled={disabled}
                  title={disabled ? look.note : undefined}
                  onClick={() => {
                    onStart(entry);
                  }}
                >
                  <ActionTile entry={entry} busy={false} />
                  <span className="flex-1">{entry.action.label}</span>
                  <ShortCount look={look} />
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
