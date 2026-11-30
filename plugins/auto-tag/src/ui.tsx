// Auto-tag's plugin UI file. Its "Auto-tag" section in a document's details panel, under Tags, is
// the short "now" answer: it asks the `reason` call which tag auto-tag added for the file as it is
// now, and why. Its "Auto-tag history" tab lists every tag it added (`history-tab.tsx`), and its
// "Auto-tag" section on its settings page previews its rules and clears its history
// (`rules-section.tsx`). It draws only with the SDK's shared Frost components.
import { defineUI, Pill, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';

import { HistoryTab } from './history-tab.js';
import { RulesSection } from './rules-section.js';
import { isRecord, line, quiet, textOrNull, useAsked } from './ui-asking.js';

/** What the `reason` call answers (see `calls.ts`). */
interface Reason {
  tag: string | null;
  reason: string | null;
}

/** Whether `answer` has the shape of a {@link Reason}: a tag and a reason, each text or `null`. */
const isReason = (answer: unknown): answer is Reason =>
  isRecord(answer) && textOrNull(answer['tag']) && textOrNull(answer['reason']);

function ReasonSection({ document, call }: SectionProps) {
  // Asked again when the document's tags change, such as after a Re-tag.
  const again = `${document.id} ${document.tagIds.join(',')}`;
  const shown = useAsked(call, 'reason', again, isReason);

  if (shown.kind === 'asking') return <p style={quiet}>Checking…</p>;
  if (shown.kind === 'failed') return <p style={quiet}>{shown.message}</p>;
  const { tag, reason } = shown.answer;
  if (tag === null) return <p style={quiet}>Auto-tag hasn’t tagged this file by its type.</p>;
  return (
    <div style={{ ...line, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <Pill tone="accent">{tag}</Pill>
      <span style={{ color: 'var(--ink-2)' }}>{reason}</span>
    </div>
  );
}

export default defineUI({
  sections: { reason: ReasonSection },
  tabs: { history: HistoryTab },
  settingsSections: { rules: RulesSection },
});
