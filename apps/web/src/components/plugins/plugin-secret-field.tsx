'use client';

import { TextButton } from '@paperstack/ui/components/text-button';
import { FieldNote, fieldBoxClass } from '@paperstack/ui/components/text-field';
import { cn } from '@paperstack/ui/lib/cn';
import { CircleAlert } from 'lucide-react';
import { type SecretSetting, secretLine } from '@/plugin-settings';

/** How a secret stands: who set it and when, "Not set", or in red that it can't be read. */
function SecretState({ id, secret }: { id: string; secret: SecretSetting }) {
  const line = secretLine(secret);
  if (secret.state === 'unreadable')
    return (
      <p id={id} className="flex items-start gap-1.5 text-label text-danger">
        <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
        {line}
      </p>
    );
  return (
    <p id={id} className="text-label text-ink-2">
      {line}
    </p>
  );
}

/**
 * One secret on the form, never shown back, not even in part: its label with the required mark,
 * its help, and how it stands ("Set 12 Oct by Sara Lind", "Not set", or in red "Can't be read,
 * enter it again"). A set secret has Replace, which opens an empty box for the new one, and Clear
 * when it is optional; one not set (or unreadable) has the box at once. `pending` is what the
 * save will do: a typed value, `null` to clear, or nothing (`undefined`), which `onChange` sets.
 * `id` is its first control's, which the form's list of problems links to.
 */
export function PluginSecretField({
  secret,
  id,
  pending,
  error,
  disabled,
  onChange,
}: {
  secret: SecretSetting;
  id: string;
  pending: string | null | undefined;
  error?: string | undefined;
  disabled: boolean;
  onChange: (pending: string | null | undefined) => void;
}) {
  const stateId = `${id}-state`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [secret.help === null ? undefined : helpId, stateId]
    .concat(error === undefined ? [] : [errorId])
    .filter(Boolean)
    .join(' ');
  const typing = typeof pending === 'string' || (pending === undefined && secret.state !== 'set');
  return (
    <div data-testid={`secret-field-${secret.key}`} className="scroll-mt-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {/* While no box is open, the label names nothing: Replace keeps its own name. */}
        <label htmlFor={typing ? id : undefined} className="text-sm font-medium">
          {secret.label}
        </label>
        {secret.required && <span className="text-xs font-medium text-ink-3">Required</span>}
      </div>
      {secret.help !== null && (
        <p id={helpId} className="mt-0.5 text-label text-ink-2">
          {secret.help}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {pending === null ? (
          <p id={stateId} className="text-label text-ink-2">
            Will be cleared when you save
          </p>
        ) : (
          <SecretState id={stateId} secret={secret} />
        )}
        {pending === undefined && secret.state === 'set' && (
          <TextButton
            id={id}
            disabled={disabled}
            aria-describedby={describedBy}
            onClick={() => {
              onChange('');
            }}
          >
            Replace
          </TextButton>
        )}
        {pending === undefined && secret.state !== 'notSet' && !secret.required && (
          <TextButton
            disabled={disabled}
            onClick={() => {
              onChange(null);
            }}
          >
            Clear
          </TextButton>
        )}
        {(pending === null || (typeof pending === 'string' && secret.state === 'set')) && (
          <TextButton
            disabled={disabled}
            onClick={() => {
              onChange(undefined);
            }}
          >
            {pending === null ? 'Undo' : 'Cancel'}
          </TextButton>
        )}
      </div>
      {typing && (
        <input
          id={id}
          type="password"
          value={pending ?? ''}
          autoComplete="new-password"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy}
          placeholder={secret.state === 'set' ? 'Enter the new value' : 'Enter it'}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          className={cn(fieldBoxClass, 'mt-1.5 h-10')}
        />
      )}
      <FieldNote id={errorId} error={error} />
    </div>
  );
}
