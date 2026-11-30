'use client';

import { cn } from 'cn';
import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';

/**
 * The look of a field's box (without its height): the border, the accent ring on focus and red
 * while `aria-invalid`. For a form's own input, select or textarea drawn as {@link TextField}'s.
 */
export const fieldBoxClass =
  'w-full rounded-ctl border border-line bg-surface px-3 text-sm transition-[border-color,box-shadow] outline-none placeholder:text-ink-3 focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:opacity-60 aria-invalid:border-danger aria-invalid:focus:ring-danger/20';

type TextFieldProps = Omit<ComponentProps<'input'>, 'id'> & {
  name: string;
  label: string;
  /** Help under the field; an error takes its place. */
  hint?: string;
  error?: string;
  /** Monospace: `code` in spaced capitals (for codes), `text` as typed (for slugs). */
  mono?: 'code' | 'text';
  /** A small button inside the field's right edge. */
  action?: ReactNode;
  /** A short note on the label's line, at the right. */
  labelAside?: ReactNode;
  /** Smaller, for a box inside a menu or panel: a quieter label and a shorter input. */
  compact?: boolean;
  /**
   * The note follows the typing (reading it back, or saying what is wrong): its line is always
   * kept, so nothing shifts, and read out as it changes.
   */
  liveNote?: boolean;
};

/**
 * A labelled text input with a hint or an error under it. The error replaces the hint, turns the
 * border red and is wired to the input for screen readers (`aria-invalid`, `aria-describedby`).
 */
export function TextField({
  name,
  label,
  hint,
  error,
  mono,
  action,
  labelAside,
  compact = false,
  liveNote = false,
  className,
  ...props
}: TextFieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className={compact ? 'text-label font-medium text-ink-2' : 'text-sm font-medium'}
        >
          {label}
        </label>
        {labelAside !== undefined && (
          <span className={compact ? 'truncate text-label text-ink-3' : 'text-xs text-ink-3'}>
            {labelAside}
          </span>
        )}
      </div>
      <div className="relative mt-1">
        <input
          id={id}
          name={name}
          aria-invalid={error !== undefined}
          aria-describedby={note === undefined && !liveNote ? undefined : noteId}
          className={cn(
            compact ? 'h-9' : 'h-10',
            fieldBoxClass,
            mono !== undefined && 'font-mono',
            mono === 'code' &&
              'tracking-widest uppercase placeholder:tracking-normal placeholder:normal-case',
            action !== undefined && 'pr-10',
          )}
          {...props}
        />
        {action}
      </div>
      <FieldNote id={noteId} hint={hint} error={error} live={liveNote} />
    </div>
  );
}

/**
 * The line under a field, as `id` (for the field's `aria-describedby`): the error, with its icon,
 * in place of the hint; nothing when it has neither. A `live` line is always kept, so nothing
 * shifts, and read out as it changes.
 */
export function FieldNote({
  id,
  hint,
  error,
  live = false,
}: {
  id: string;
  hint?: string | undefined;
  error?: string | undefined;
  live?: boolean;
}) {
  if (!live && hint === undefined && error === undefined) return null;
  return (
    <p
      id={id}
      aria-live={live ? 'polite' : undefined}
      className={cn('mt-1.5 text-label', live && 'min-h-5')}
    >
      {error === undefined ? (
        <span className="text-ink-2">{hint}</span>
      ) : (
        <span className="flex items-start gap-1.5 text-danger">
          <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
          {error}
        </span>
      )}
    </p>
  );
}

/** A password field with a button that shows or hides what was typed. */
export function PasswordField(props: Omit<TextFieldProps, 'type' | 'action' | 'mono'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <TextField
      {...props}
      type={shown ? 'text' : 'password'}
      action={
        <button
          type="button"
          aria-label="Show password"
          aria-pressed={shown}
          title={shown ? 'Hide password' : 'Show password'}
          disabled={props.disabled}
          onClick={() => {
            setShown(!shown);
          }}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-ctl text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-60"
        >
          <Icon className="size-4" strokeWidth={1.75} />
        </button>
      }
    />
  );
}
