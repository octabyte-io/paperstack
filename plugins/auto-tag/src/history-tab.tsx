// Auto-tag's "Auto-tag history" tab in a document's details panel: every tag auto-tag added to the
// document, across its versions, newest first (the latest 100), as its `history` call answers
// them. It only shows; it has no buttons.
import { Pill, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import type { CSSProperties } from 'react';

import { isRecord, line, quiet, useAsked } from './ui-asking.js';

/**
 * One record, as the `history` call answers it (see `calls.ts`). An auto-tag older than version
 * numbers (0.9) answers none at all, shown as "—" like a record kept before they were noted.
 */
interface HistoryRecord {
  versionNumber?: number | null;
  tagName: string;
  reason: string;
  taggedAt: string;
}

/** Whether `value` has the shape of a {@link HistoryRecord}. */
const isHistoryRecord = (value: unknown): value is HistoryRecord =>
  isRecord(value) &&
  (value['versionNumber'] == null || typeof value['versionNumber'] === 'number') &&
  typeof value['tagName'] === 'string' &&
  typeof value['reason'] === 'string' &&
  typeof value['taggedAt'] === 'string';

/** Whether `answer` is what the `history` call answers: its records. */
const isHistory = (answer: unknown): answer is { records: HistoryRecord[] } =>
  isRecord(answer) && Array.isArray(answer['records']) && answer['records'].every(isHistoryRecord);

const row: CSSProperties = {
  ...line,
  display: 'grid',
  gridTemplateColumns: '5rem auto 1fr auto',
  alignItems: 'center',
  gap: '0.5rem',
  borderTop: '1px solid var(--line)',
};

export function HistoryTab({ document, call, person }: SectionProps) {
  // Asked again when the document's tags change, such as after a Re-tag.
  const shown = useAsked(call, 'history', `${document.id} ${document.tagIds.join(',')}`, isHistory);

  if (shown.kind === 'asking') return <p style={quiet}>Checking…</p>;
  if (shown.kind === 'failed') return <p style={quiet}>{shown.message}</p>;
  const { records } = shown.answer;
  if (records.length === 0) return <p style={quiet}>Auto-tag hasn’t tagged this document.</p>;
  const day = new Intl.DateTimeFormat(person.language, { dateStyle: 'medium' });
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Auto-tag history">
      {records.map((record, index) => (
        <li key={`${record.taggedAt} ${String(index)}`} style={row}>
          <span style={{ color: 'var(--ink-3)' }}>
            {record.versionNumber == null ? '—' : `Version ${String(record.versionNumber)}`}
          </span>
          <Pill tone="accent">{record.tagName}</Pill>
          <span style={{ color: 'var(--ink-2)' }}>{record.reason}</span>
          <time dateTime={record.taggedAt} style={{ color: 'var(--ink-3)' }}>
            {day.format(new Date(record.taggedAt))}
          </time>
        </li>
      ))}
    </ul>
  );
}
