'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { ChevronDown, UserMinus } from 'lucide-react';
import { type LevelChoice, levelChoices } from '@/folder-access';
import { type FolderLevel, levelWords } from '@/levels';

/**
 * The level menu at the end of a row of the "Who has access" panel: a small button showing the
 * level ("Can edit ▾") whose menu (glass, a frame element) lists every level with its one-line
 * note, greying out those past `maxLevel` (or as `choices` says), then "Remove access" when
 * `onRemove` is given.
 */
export function LevelMenu({
  level,
  maxLevel,
  choices = levelChoices(maxLevel),
  label,
  disabled = false,
  onPick,
  onRemove,
}: {
  level: FolderLevel;
  /** The most the person's role lets them use; not known greys out nothing. */
  maxLevel?: FolderLevel | undefined;
  /** The levels offered, when something other than the role greys some out. */
  choices?: LevelChoice[];
  /** The button's accessible name, such as "Level of Sara Hill" (the level is added to it). */
  label: string;
  disabled?: boolean;
  onPick: (level: FolderLevel) => void;
  onRemove?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${label}: ${levelWords[level]}`}
        className="inline-flex h-10 shrink-0 items-center gap-1 rounded-ctl px-2.5 text-sm text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60 data-popup-open:bg-hover md:h-8"
      >
        {levelWords[level]}
        <ChevronDown aria-hidden className="size-3.5 text-ink-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup
          value={level}
          onValueChange={(picked: FolderLevel) => {
            onPick(picked);
          }}
        >
          {choices.map((choice) => (
            <DropdownMenuRadioItem
              key={choice.level}
              value={choice.level}
              label={choice.label}
              disabled={!choice.reachable}
              closeOnClick
              className="items-start"
            >
              <div>
                <div className="font-medium">{choice.label}</div>
                <div className="text-xs text-ink-3">{choice.note}</div>
              </div>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {onRemove && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem danger onClick={onRemove}>
              <UserMinus aria-hidden strokeWidth={1.75} />
              Remove access
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
