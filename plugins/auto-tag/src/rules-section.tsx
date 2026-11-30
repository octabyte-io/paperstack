// Auto-tag's "Auto-tag" section on its own page under Settings → Plugins, for the Owner and Admins:
// a preview of its rules with the saved settings (its `rules` call), then "Clear auto-tag history",
// which asks first and forgets its records through its `clear-history` call. The tags stay.
import {
  InlineConfirm,
  type SettingsSectionProps,
  toast,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useState } from 'react';

import { isRecord, line, quiet, useAsked } from './ui-asking.js';

/** One group's rule, as the `rules` call answers it (see `settings-calls.ts`). */
interface GroupRule {
  group: string;
  label: string;
  fileTypes: string;
  tagName: string;
  color: string;
  added: number;
}

/** What the `rules` call answers. */
interface Rules {
  tagByFileType: boolean;
  groups: GroupRule[];
}

/** Whether `value` has the shape of a {@link GroupRule}. */
const isGroupRule = (value: unknown): value is GroupRule =>
  isRecord(value) &&
  ['group', 'label', 'fileTypes', 'tagName', 'color'].every(
    (key) => typeof value[key] === 'string',
  ) &&
  typeof value['added'] === 'number';

/** Whether `answer` is what the `rules` call answers. */
const isRules = (answer: unknown): answer is Rules =>
  isRecord(answer) &&
  typeof answer['tagByFileType'] === 'boolean' &&
  Array.isArray(answer['groups']) &&
  answer['groups'].every(isGroupRule);

const row: CSSProperties = {
  ...line,
  display: 'grid',
  gridTemplateColumns: '1fr auto auto',
  alignItems: 'center',
  gap: '0.75rem',
  borderTop: '1px solid var(--line)',
};

/** A tag's name with a dot in its colour, as PaperStack's tag colours draw it. */
function TagName({ name, color }: { name: string; color: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
      <span
        aria-hidden
        style={{
          width: '0.5rem',
          height: '0.5rem',
          borderRadius: '9999px',
          background: `var(--color-${color}-500)`,
        }}
      />
      {name}
    </span>
  );
}

/** "3 added", in the page's language. */
const addedText = (added: number, language: string) =>
  `${new Intl.NumberFormat(language).format(added)} added`;

export function RulesSection({ call, person }: SettingsSectionProps) {
  // Bumped after clearing, so the counts are read again.
  const [cleared, setCleared] = useState(0);
  const [clearing, setClearing] = useState(false);
  const shown = useAsked(call, 'rules', cleared, isRules);

  const clear = () => {
    setClearing(true);
    void call('clear-history', null).then((outcome) => {
      setClearing(false);
      if (!outcome.ok) {
        toast(outcome.message, { tone: 'error' });
        return;
      }
      const { answer } = outcome;
      toast(
        isRecord(answer) && typeof answer['message'] === 'string'
          ? answer['message']
          : 'Cleared auto-tag history',
      );
      setCleared((times) => times + 1);
    });
  };

  return (
    <div>
      {shown.kind === 'asking' && <p style={quiet}>Checking…</p>}
      {shown.kind === 'failed' && <p style={quiet}>{shown.message}</p>}
      {shown.kind === 'answered' && (
        <>
          <p style={line}>Tagging new documents: {shown.answer.tagByFileType ? 'on' : 'off'}</p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Auto-tag rules">
            {shown.answer.groups.map((rule) => (
              <li key={rule.group} style={row}>
                <span style={{ color: 'var(--ink-2)' }}>
                  {rule.label}: {rule.fileTypes}
                </span>
                <TagName name={rule.tagName} color={rule.color} />
                <span style={{ color: 'var(--ink-3)' }}>
                  {addedText(rule.added, person.language)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div style={{ ...line, borderTop: '1px solid var(--line)' }}>
        <InlineConfirm
          label="Clear auto-tag history"
          question="Clear auto-tag history?"
          confirmLabel="Yes, clear history"
          backLabel="Keep history"
          danger
          busy={clearing}
          onConfirm={clear}
        >
          Its record of every tag it added goes. The tags stay on your documents.
        </InlineConfirm>
      </div>
    </div>
  );
}
