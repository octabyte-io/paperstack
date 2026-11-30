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
import { ChevronDown } from 'lucide-react';
import { type GivableRole, roleChoice, roleChoices } from '@/roles';

/**
 * The role picker: a small dropdown button showing the current role, whose menu (glass, a frame
 * element) lists Admin, Member and Viewer, each with its one-line summary. Never offers Owner.
 * `fullWidth` draws it as a form field, as wide as its container; otherwise it is a compact button.
 */
export function RolePicker({
  value,
  onChange,
  label,
  fullWidth = false,
  disabled = false,
  'aria-describedby': describedBy,
}: {
  value: GivableRole;
  onChange: (role: GivableRole) => void;
  /** The button's accessible name, such as "Role" or "Role of Tom Becker". */
  label: string;
  fullWidth?: boolean;
  disabled?: boolean;
  'aria-describedby'?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${label}: ${roleChoice(value).name}`}
        aria-describedby={describedBy}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-ctl border border-line bg-surface text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60 data-popup-open:bg-hover',
          fullWidth ? 'h-10 w-full justify-between px-3' : 'h-8 px-2.5',
        )}
      >
        {roleChoice(value).name}
        <ChevronDown className={cn('text-ink-3', fullWidth ? 'size-4' : 'size-3.5')} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={fullWidth ? 'start' : 'end'}
        className={fullWidth ? 'w-(--anchor-width)' : 'w-72'}
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(role: GivableRole) => {
            onChange(role);
          }}
        >
          <DropdownMenuLabel>Role</DropdownMenuLabel>
          {roleChoices.map(({ role, name, summary }) => (
            <DropdownMenuRadioItem key={role} value={role} closeOnClick className="items-start">
              <div>
                <div className="font-medium">{name}</div>
                <div className="text-xs text-ink-3">{summary}</div>
              </div>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
