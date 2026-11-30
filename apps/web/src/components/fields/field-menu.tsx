'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@paperstack/ui/components/dropdown-menu';
import {
  ArrowDown,
  ArrowUp,
  ListChecks,
  Pencil,
  Trash2,
  UserRound,
  UsersRound,
} from 'lucide-react';
import Link from 'next/link';
import { MoreMenuTrigger } from '@/components/more-menu-trigger';

/**
 * A field's ⋯ menu (glass, a frame element): Rename, Move up, Move down and Delete; a field with
 * options also offers Manage options, opening its options page at `optionsHref`. A move is off (its
 * handler `undefined`) on the first or last row. It is the way to reorder on a phone or by keyboard.
 * A user field (its `allowMultiple` set) also offers "Allow more than one person", or "Allow only
 * one person" when it already allows several.
 */
export function FieldMenu({
  name,
  optionsHref,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
  allowMultiple,
  onAllowMultiple,
}: {
  name: string;
  /** A select or multi-select field's options page; `undefined` on other types. */
  optionsHref: string | undefined;
  onRename: () => void;
  onMoveUp: (() => void) | undefined;
  onMoveDown: (() => void) | undefined;
  onDelete: () => void;
  /** A user field's setting; `undefined` on other types, which have none. */
  allowMultiple: boolean | undefined;
  onAllowMultiple: ((allowMultiple: boolean) => void) | undefined;
}) {
  return (
    <DropdownMenu>
      <MoreMenuTrigger name={name} />
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem onClick={onRename}>
          <Pencil aria-hidden />
          Rename
        </DropdownMenuItem>
        {optionsHref && (
          <DropdownMenuItem render={<Link href={optionsHref} />}>
            <ListChecks aria-hidden />
            Manage options
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={!onMoveUp} onClick={onMoveUp}>
          <ArrowUp aria-hidden />
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!onMoveDown} onClick={onMoveDown}>
          <ArrowDown aria-hidden />
          Move down
        </DropdownMenuItem>
        {allowMultiple !== undefined && onAllowMultiple && (
          <DropdownMenuItem
            onClick={() => {
              onAllowMultiple(!allowMultiple);
            }}
          >
            {allowMultiple ? <UserRound aria-hidden /> : <UsersRound aria-hidden />}
            {allowMultiple ? 'Allow only one person' : 'Allow more than one person'}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem danger onClick={onDelete}>
          <Trash2 aria-hidden />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
