'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { cn } from '@paperstack/ui/lib/cn';
import { type TagColor, tagColorNames, tagDotClasses } from '@/tag-colors';

/**
 * A tag's color dot as a button: its menu (glass, a frame element) lists the 12 colors, and
 * picking one calls `onPick` at once.
 */
export function TagColorMenu({
  name,
  color,
  onPick,
}: {
  /** The tag's name, for the button's accessible name. */
  name: string;
  color: TagColor;
  onPick: (color: TagColor) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Change the color of ${name}`}
        title="Change color"
        className="grid size-6 shrink-0 place-items-center rounded-full outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 data-popup-open:bg-hover"
      >
        <span className={cn('size-3 rounded-full', tagDotClasses[color])} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        <DropdownMenuRadioGroup
          value={color}
          onValueChange={(picked: TagColor) => {
            if (picked !== color) onPick(picked);
          }}
        >
          <DropdownMenuLabel>Color</DropdownMenuLabel>
          {tagColorNames.map((option) => (
            <DropdownMenuRadioItem key={option} value={option} closeOnClick>
              <span className={cn('size-3 rounded-full', tagDotClasses[option])} />
              <span className="capitalize">{option}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
