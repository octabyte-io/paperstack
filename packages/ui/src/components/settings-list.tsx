import type { ReactNode } from 'react';
import { CodeTag } from './code-tag';

/** One read-only setting: what it is, its value, and the name it is set by (such as an env var). */
export interface SettingLine {
  label: string;
  value: ReactNode;
  tag: string;
}

/**
 * Settings shown read-only, one per line: the label, the value, and a tag naming where it is set.
 * On narrow screens each line stacks.
 */
export function SettingsList({ lines }: { lines: SettingLine[] }) {
  return (
    <dl className="divide-y divide-line rounded-ctl border border-line bg-surface">
      {lines.map(({ label, value, tag }) => (
        <div
          key={tag}
          className="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-center sm:gap-3"
        >
          <dt className="text-ink-2">{label}</dt>
          <dd className="min-w-0 font-medium break-words">{value}</dd>
          <dd>
            <CodeTag>{tag}</CodeTag>
          </dd>
        </div>
      ))}
    </dl>
  );
}
