'use client';

import { RuleChecklist } from '@paperstack/ui/components/rule-checklist';
import { PasswordField } from '@paperstack/ui/components/text-field';
import { type ChecklistContext, passwordChecklist } from '@/password-checklist';

/**
 * A new-password field: the password with the eye, the rules hint, and the live checklist under
 * it, ticking as the user types. The checklist is only a hint; `error` is the api's own message.
 */
export function NewPasswordField({
  name,
  value,
  onChange,
  error,
  checklist,
  autoFocus,
}: {
  /** The field's name, as the api names it. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  /** What the checklist compares the password with. */
  checklist: ChecklistContext;
  autoFocus?: boolean;
}) {
  return (
    <div>
      <PasswordField
        name={name}
        label="New password"
        hint="At least 12 characters. A short sentence works well."
        error={error}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        required
        minLength={12}
        maxLength={128}
        autoComplete="new-password"
        autoFocus={autoFocus}
      />
      <RuleChecklist
        label="Password rules"
        rules={passwordChecklist(value, checklist)}
        className="mt-3"
      />
    </div>
  );
}
