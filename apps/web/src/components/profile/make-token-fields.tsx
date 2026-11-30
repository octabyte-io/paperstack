'use client';

import { Button } from '@paperstack/ui/components/button';
import { Calendar } from '@paperstack/ui/components/calendar';
import { PasswordField, TextField } from '@paperstack/ui/components/text-field';
import { cn } from '@paperstack/ui/lib/cn';
import { useNow } from '@paperstack/ui/lib/use-now';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { expiryChoices, expiryOf, type ScopeChoice, shownMoment } from '@/access-tokens';
import type { MakeTokenForm } from '@/components/profile/use-make-token';

/** A problem under a group of choices, read out as it appears. */
function GroupError({ id, error }: { id: string; error: string | undefined }) {
  if (error === undefined) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-label text-danger">
      <CircleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
      {error}
    </p>
  );
}

/** The scope checklist: the ones the role can't pick are greyed, with the reason under them. */
function ScopeChecklist({ form, scopes }: { form: MakeTokenForm; scopes: ScopeChoice[] }) {
  const error = form.failure?.fieldErrors.scopes;
  return (
    <fieldset aria-describedby={error === undefined ? undefined : 'token-scopes-error'}>
      <legend className="text-sm font-medium">Scopes</legend>
      <p className="mt-0.5 text-label text-ink-2">What scripts may do with this token.</p>
      <ul className="mt-2 divide-y divide-line rounded-ctl border border-line">
        {scopes.map(({ scope, words, blocked }) => (
          <li key={scope}>
            <label
              className={cn(
                'flex items-start gap-2.5 px-3 py-2',
                blocked === undefined ? 'cursor-pointer hover:bg-hover' : 'cursor-not-allowed',
              )}
            >
              <input
                type="checkbox"
                value={scope}
                className="mt-0.5 size-4 cursor-pointer accent-accent disabled:cursor-not-allowed"
                disabled={blocked !== undefined}
                checked={form.scopes.includes(scope)}
                onChange={(event) => {
                  form.toggleScope(scope, event.target.checked);
                }}
              />
              <span className={cn('min-w-0 text-sm', blocked !== undefined && 'opacity-60')}>
                <span className="font-mono text-xs">{scope}</span>
                <span className="block text-ink-2">{words}</span>
                {blocked !== undefined && (
                  <span className="block text-label text-ink-3">{blocked}</span>
                )}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <GroupError id="token-scopes-error" error={error} />
    </fieldset>
  );
}

/**
 * The expiry chips (no "never"), 30 days to start, with the end read back; a custom date opens the
 * calendar, and a day out of reach says so.
 */
function ExpiryPicker({ form }: { form: MakeTokenForm }) {
  const now = useNow() ?? new Date();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const custom = form.expiry === 'custom';
  const showCalendar = custom && (calendarOpen || form.customDay === null);
  const chosen = expiryOf(form.expiry, form.customDay, now);
  const error =
    form.failure?.fieldErrors.expiry ??
    ('problem' in chosen && form.customDay !== null ? chosen.problem : undefined);
  return (
    <div>
      <p id="token-expiry-label" className="text-sm font-medium">
        Expires
      </p>
      <div
        role="radiogroup"
        aria-labelledby="token-expiry-label"
        className="mt-1.5 flex flex-wrap gap-1.5"
      >
        {expiryChoices.map(({ value, label }) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={form.expiry === value}
            onClick={() => {
              form.setExpiry(value);
            }}
            className={cn(
              'h-7 rounded-full border px-3 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              form.expiry === value
                ? 'border-accent bg-accent/12 font-medium text-accent'
                : 'border-line bg-surface text-ink-2 hover:bg-hover hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {showCalendar && (
        <div className="mt-2 rounded-ctl border border-line">
          <Calendar
            value={form.customDay}
            onPick={(day) => {
              form.setCustomDay(day);
              setCalendarOpen(false);
            }}
            onClear={() => {
              form.setCustomDay(null);
            }}
            onClose={() => {
              setCalendarOpen(false);
            }}
          />
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {error === undefined && 'endsAt' in chosen && (
          <p className="text-label text-ink-2">Ends {shownMoment(chosen.endsAt)}</p>
        )}
        {custom && !showCalendar && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setCalendarOpen(true);
            }}
          >
            Change day
          </Button>
        )}
      </div>
      <GroupError id="token-expiry-error" error={error} />
    </div>
  );
}

/**
 * The Make token form's fields: the name, the scope checklist, the expiry and the current password.
 * Enter or the pop-up's Make token button submits it (`id`).
 */
export function MakeTokenFields({
  id,
  form,
  scopes,
  email,
}: {
  id: string;
  form: MakeTokenForm;
  scopes: ScopeChoice[];
  email: string;
}) {
  const errors = form.failure?.fieldErrors;
  return (
    <form
      id={id}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        form.submit();
      }}
      className="mx-4 rounded-panel border border-line bg-surface p-4"
    >
      {/* For password managers: the account whose password this is. */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <fieldset disabled={form.busy} className="space-y-5">
        <TextField
          name="name"
          label="Name"
          hint="Say what it's for, such as “Backup script”."
          autoComplete="off"
          autoFocus
          maxLength={200}
          value={form.name}
          error={errors?.name}
          onChange={(event) => {
            form.setName(event.target.value);
          }}
        />
        <ScopeChecklist form={form} scopes={scopes} />
        <ExpiryPicker form={form} />
        <PasswordField
          name="currentPassword"
          label="Current password"
          hint="To make sure it's you."
          autoComplete="current-password"
          value={form.currentPassword}
          error={errors?.currentPassword}
          onChange={(event) => {
            form.setCurrentPassword(event.target.value);
          }}
        />
      </fieldset>
    </form>
  );
}
