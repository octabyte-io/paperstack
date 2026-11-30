'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@paperstack/ui/components/dropdown-menu';
import { RuleChecklist } from '@paperstack/ui/components/rule-checklist';
import { ChevronDown, CircleAlert } from 'lucide-react';
import { useId } from 'react';
import { type DefaultLevel, defaultLevelChoices, everyoneCan } from '@/default-level';
import { levelWords } from '@/levels';

/**
 * The "Default level for everyone" part of the organization form: its help, a choice from Can view
 * to Can delete (a menu, glass as a frame element), the api's message when it refused the choice,
 * and the "Everyone can…" checklist under it, ticking live what the chosen level allows.
 */
export function DefaultLevelField({
  value,
  onChange,
  error,
  disabled,
}: {
  value: DefaultLevel;
  onChange: (level: DefaultLevel) => void;
  error?: string | undefined;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-3 border-t border-line pt-5">
      <legend className="float-left w-full text-sm font-semibold">
        Default level for everyone
      </legend>
      <p className="clear-left pt-1 text-sm text-ink-3">
        What everyone gets in a folder that doesn&apos;t name them. Naming someone on a folder
        replaces it there, higher or lower. The Owner and Admins always have every level.
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`Default level: ${levelWords[value]}`}
          aria-describedby={error ? `${id}-error` : undefined}
          className="inline-flex h-10 w-full items-center justify-between rounded-ctl border border-line bg-surface px-3 text-sm outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60 data-popup-open:bg-hover"
        >
          {levelWords[value]}
          <ChevronDown className="size-4 text-ink-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--anchor-width)">
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(level: DefaultLevel) => {
              onChange(level);
            }}
          >
            {defaultLevelChoices.map(({ level, words }) => (
              <DropdownMenuRadioItem key={level} value={level} closeOnClick>
                {words}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-label text-danger">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
          {error}
        </p>
      )}
      <div>
        <p aria-hidden className="text-label font-medium text-ink-2">
          Everyone can…
        </p>
        <RuleChecklist
          rules={everyoneCan(value)}
          label="Everyone can…"
          spoken={{ met: 'allowed', unmet: 'not allowed' }}
          className="mt-1.5"
        />
        <p className="mt-2 text-label text-ink-3">
          Roles still apply: Viewers never go past downloading.
        </p>
      </div>
    </fieldset>
  );
}
