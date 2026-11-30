'use client';

import { Pill } from '@paperstack/ui/components/pill';
import { BareSwitch } from '@paperstack/ui/components/switch';
import { TextButton } from '@paperstack/ui/components/text-button';
import { FieldNote, fieldBoxClass } from '@paperstack/ui/components/text-field';
import { cn } from '@paperstack/ui/lib/cn';
import {
  type DraftValue,
  hasDefault,
  limitsOf,
  type PlainSetting,
  type SettingTag,
  shownValue,
  tagOf,
  tickedOf,
} from '@/plugin-settings';
import { ChoicesPicker } from './plugin-choices-picker';

const tagTones = {
  Default: 'neutral',
  Changed: 'accent',
  'Not set': 'neutral',
} as const satisfies Record<SettingTag, string>;

/** What each control is told: its ids, its value, and where its changes go. */
interface ControlProps {
  setting: PlainSetting;
  id: string;
  labelId: string;
  describedBy: string;
  value: DraftValue;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: DraftValue) => void;
}

/**
 * The control for one setting's kind: a switch, a text box (taller when multi-line), a number box,
 * a select, or checkboxes for a pick-several setting.
 */
function SettingControl({
  setting,
  id,
  labelId,
  describedBy,
  value,
  invalid,
  disabled,
  onChange,
}: ControlProps) {
  if (setting.type === 'multi_select')
    return (
      <ChoicesPicker
        setting={setting}
        id={id}
        labelId={labelId}
        describedBy={describedBy}
        ticked={tickedOf(setting, value)}
        invalid={invalid}
        disabled={disabled}
        onChange={onChange}
      />
    );
  const shown = shownValue(setting, value);
  const shared = { id, disabled, 'aria-invalid': invalid, 'aria-describedby': describedBy };
  if (setting.type === 'toggle')
    return <BareSwitch {...shared} checked={shown === true} onChange={onChange} />;
  const text = typeof shown === 'string' ? shown : '';
  if (setting.type === 'select')
    return (
      <select
        {...shared}
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(fieldBoxClass, 'h-10')}
      >
        {!setting.options.some((option) => option.value === text) && (
          <option value="">Pick one</option>
        )}
        {setting.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  if (setting.type === 'text' && setting.multiline)
    return (
      <textarea
        {...shared}
        rows={3}
        value={text}
        spellCheck={false}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(fieldBoxClass, 'block resize-y py-2')}
      />
    );
  return (
    <input
      {...shared}
      type="text"
      value={text}
      autoComplete="off"
      spellCheck={false}
      inputMode={setting.type === 'number' ? (setting.integer ? 'numeric' : 'decimal') : undefined}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      className={cn(fieldBoxClass, 'h-10', setting.type === 'number' && 'max-w-40')}
    />
  );
}

/**
 * One setting on the form: its label with the required mark and its "Default", "Changed" or "Not
 * set" tag (with "Use default" to clear a value of the person's own), the help under the label, its
 * control, and its limits under it, or its error in their place. `id` is the control's, which the
 * form's list of problems links to.
 */
export function PluginSettingField({
  setting,
  id,
  value,
  error,
  disabled,
  onChange,
}: {
  setting: PlainSetting;
  id: string;
  value: DraftValue;
  error?: string | undefined;
  disabled: boolean;
  onChange: (value: DraftValue) => void;
}) {
  const tag = tagOf(setting, value);
  const helpId = `${id}-help`;
  const noteId = `${id}-note`;
  const labelId = `${id}-label`;
  const note = limitsOf(setting);
  return (
    <div data-testid={`setting-field-${setting.key}`} className="scroll-mt-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label id={labelId} htmlFor={id} className="text-sm font-medium">
          {setting.label}
        </label>
        {setting.required && <span className="text-xs font-medium text-ink-3">Required</span>}
        <span className="ml-auto flex items-center gap-2">
          {tag === 'Changed' && hasDefault(setting) && (
            <TextButton
              disabled={disabled}
              onClick={() => {
                onChange(null);
              }}
            >
              Use default
            </TextButton>
          )}
          <span data-testid={`setting-tag-${setting.label}`}>
            <Pill tone={tagTones[tag]}>{tag}</Pill>
          </span>
        </span>
      </div>
      {setting.help !== null && (
        <p id={helpId} className="mt-0.5 text-label text-ink-2">
          {setting.help}
        </p>
      )}
      <div className="mt-1.5">
        <SettingControl
          setting={setting}
          id={id}
          labelId={labelId}
          describedBy={[
            setting.help === null ? undefined : helpId,
            note === undefined && error === undefined ? undefined : noteId,
          ]
            .filter(Boolean)
            .join(' ')}
          value={value}
          invalid={error !== undefined}
          disabled={disabled}
          onChange={onChange}
        />
      </div>
      <FieldNote id={noteId} hint={note} error={error} />
    </div>
  );
}
