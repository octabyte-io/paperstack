// The "Filled in automatically" card in AI's "AI suggestions" section: under a small heading, one
// solid card with a line per value AI filled in itself (see `automatic-fill.ts`), above the
// "Waiting for you" card, with the run's footer under it. Each line, as its kind draws it (see
// `fill-kinds.tsx`): its label in small capitals, the value written, and under it, in grey, "Was:
// …" for a replaced title, or "Changed since · can't be undone here" once the document's value
// changed since (a tag taken off), naming no one. For people who may edit the document, a small
// Undo on the right of each line still holding the AI's value, named for it ("Undo Title", "Undo
// tag acme", "Undo Total"), and "Undo all" on the right of the heading while one can still be
// undone, its summary a status line at the bottom of the card (see `use-undo-fills.tsx`). An
// undone line shows its value struck through, with "Undone by you · just now" or the person's
// name, and no Undo. Values are always plain text, never HTML. Styled inline on the app's colour
// variables, as the app's Tailwind build never sees this file.
import { Button, TextButton } from '@octabyte-io/paperstack-plugin-sdk/ui';
import type { CSSProperties, ReactNode } from 'react';

import { fillKindOf, fillName } from './fill-kinds.js';
import { quiet } from './quiet.js';
import { label } from './suggestion-row.js';
import { timeAgo } from './time-ago.js';
import type { ShownFill } from './use-suggestions.js';
import { type FillUndos, undoable } from './use-undo-fills.js';

/** A small heading over one of the section's cards, such as "FILLED IN AUTOMATICALLY". */
export function CardHeading({ children }: { children: ReactNode }) {
  return <h4 style={{ ...label, margin: '0.25rem 0 0' }}>{children}</h4>;
}

/** "just now" within a minute, else "4 minutes ago"-like, in `language`. */
const stampOf = (at: string, language: string) =>
  Math.abs(Date.now() - Date.parse(at)) < 60_000 ? 'just now' : timeAgo(at, language);

/**
 * The grey line under a filled value, for a person reading `language`: who undid it and when,
 * that it was changed since, or the title it replaced.
 */
function underLine(fill: ShownFill, language: string): string | undefined {
  if (fill.state === 'undone') {
    const who = fill.decidedBy?.you === true ? 'you' : (fill.decidedBy?.name ?? 'someone');
    const when = fill.decidedAt === null ? '' : ` · ${stampOf(fill.decidedAt, language)}`;
    return `Undone by ${who}${when}`;
  }
  if (fill.changedSince) return 'Changed since · can’t be undone here';
  return fill.was === null ? undefined : `Was: ${fill.was}`;
}

/** How the card's Undo buttons work: none for people who may not edit the document. */
type Undoing = (Pick<FillUndos, 'undo' | 'undoAll' | 'undoStatus'> & { busy: boolean }) | undefined;

/** One filled value's line, for a person reading `language`, with Undo while `undoing` allows it. */
function FilledLine({
  fill,
  language,
  undoing,
}: {
  fill: ShownFill;
  language: string;
  undoing: Undoing;
}) {
  const under = underLine(fill, language);
  const kind = fillKindOf(fill);
  const value = kind.value(fill, language);
  return (
    <li
      aria-label={fillName(fill)}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.5rem',
        padding: '0.625rem 0.75rem',
        borderTop: '1px solid var(--line)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <span style={label}>{kind.label(fill)}</span>
        <p style={{ margin: '0.125rem 0 0', color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
          {fill.state === 'undone' ? <s style={{ color: 'var(--ink-3)' }}>{value}</s> : value}
        </p>
        {under !== undefined && <p style={{ ...quiet, marginTop: '0.125rem' }}>{under}</p>}
      </div>
      {undoing !== undefined && undoable(fill) && (
        <Button
          size="sm"
          aria-label={`Undo ${fillName(fill)}`}
          disabled={undoing.busy}
          onClick={() => void undoing.undo(fill)}
        >
          Undo
        </Button>
      )}
    </li>
  );
}

/**
 * The card's heading, its lines for `filled`, its status line and `footer`, in the card style
 * `card`, for a person reading `language`; with Undo and "Undo all" while `undoing` is given.
 */
export function FilledCard({
  filled,
  card,
  footer,
  language,
  undoing,
}: {
  filled: readonly ShownFill[];
  card: CSSProperties;
  footer: ReactNode;
  language: string;
  undoing: Undoing;
}) {
  const status = undoing?.undoStatus;
  return (
    <section aria-label="Filled in automatically" style={{ display: 'grid', gap: '0.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <CardHeading>Filled in automatically</CardHeading>
        {undoing !== undefined && filled.some(undoable) && (
          <TextButton
            aria-label="Undo all automatic fills"
            disabled={undoing.busy}
            onClick={() => void undoing.undoAll()}
          >
            Undo all
          </TextButton>
        )}
      </div>
      <div style={card}>
        <ul
          aria-label="Filled in automatically"
          style={{ listStyle: 'none', margin: '-1px 0 0', padding: 0 }}
        >
          {filled.map((fill) => (
            <FilledLine key={fill.id} fill={fill} language={language} undoing={undoing} />
          ))}
        </ul>
        {status !== undefined && (
          <p
            role="status"
            style={{
              ...quiet,
              margin: 0,
              padding: '0.5rem 0.75rem',
              borderTop: '1px solid var(--line)',
            }}
          >
            {status}
          </p>
        )}
        {footer}
      </div>
    </section>
  );
}
