// One AI suggestion's row in the "AI suggestions" card, saying "Made from version N" beside its
// kind when the version whose run made it is no longer current. Waiting: "Now: …" (the document's
// current value) in grey and the suggestion in bold, with Accept, Edit and Reject for people who
// may edit the document; Edit swaps the suggestion for a box holding it, whose text Accept writes.
// Decided: a tick and the value written, or the value struck through, with who decided and when.
// Values are always plain text, never HTML. Styled inline on the app's colour variables, as the
// app's Tailwind build never sees this file.
import { Button } from '@octabyte-io/paperstack-plugin-sdk/ui';
import type { CSSProperties } from 'react';

import { quiet } from './quiet.js';
import { timeAgo } from './time-ago.js';
import type { Accepting, Decisions } from './use-decisions.js';
import type { ShownSuggestion } from './use-suggestions.js';

/** A row's kind, such as "TITLE", in small capitals. */
export const label: CSSProperties = {
  ...quiet,
  fontWeight: 500,
  letterSpacing: '0.025em',
  textTransform: 'uppercase',
};
const box: CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  marginTop: '0.25rem',
  padding: '0.375rem 0.5rem',
  border: '1px solid var(--line)',
  borderRadius: '0.375rem',
  background: 'var(--surface)',
  color: 'var(--ink)',
  font: 'inherit',
  resize: 'vertical',
};
const buttons: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.375rem',
  marginTop: '0.5rem',
};

const kindNames = { title: 'Title', description: 'Description' } as const;

/** A tick, drawn inline as no icon set of ours is here. */
export function Tick() {
  return (
    <svg
      aria-label="Accepted"
      role="img"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      style={{ flexShrink: 0, marginTop: '0.25rem' }}
    >
      <path d="M2 6.5 4.75 9 10 3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** "Accepted by you · 3 minutes ago · edited before accepting"-like, for a decided `suggestion`. */
export function decidedLine(
  suggestion: Pick<ShownSuggestion, 'decidedBy' | 'decidedAt' | 'state' | 'edited'>,
  language: string,
): string {
  const { decidedBy, decidedAt, state, edited } = suggestion;
  if (state === 'accepted' && (decidedBy ?? null) === null) return 'Already in the document';
  const who = decidedBy?.you === true ? 'you' : (decidedBy?.name ?? 'someone');
  const parts = [`${state === 'accepted' ? 'Accepted' : 'Rejected'} by ${who}`];
  if (decidedAt !== null) parts.push(timeAgo(decidedAt, language));
  if (state === 'accepted' && edited) parts.push('edited before accepting');
  return parts.join(' · ');
}

/** What a row is told: its suggestion, the document's value now, and how deciding stands. */
export interface RowProps {
  readonly suggestion: ShownSuggestion;
  readonly now: string;
  /** The document's current version's number: a row made from another one says which. */
  readonly currentVersion: number;
  readonly language: string;
  readonly canDecide: boolean;
  readonly decisions: Decisions;
  /** The Edit box's text while it is open; undefined while closed. */
  readonly draft: string | undefined;
  readonly setDraft: (draft: string | undefined) => void;
}

/** The value a waiting row writes on Accept: the Edit box's text, or the suggestion's. */
export const acceptingOf = (suggestion: ShownSuggestion, draft: string | undefined): Accepting => ({
  suggestion,
  value: draft ?? suggestion.value,
});

/** A waiting suggestion's value and, for people who may edit, its buttons or its Edit box. */
function Waiting({ suggestion, now, canDecide, decisions, draft, setDraft }: RowProps) {
  const name = kindNames[suggestion.kind];
  const Box = suggestion.kind === 'title' ? 'input' : 'textarea';
  return (
    <>
      <p style={{ ...quiet, marginTop: '0.125rem' }}>Now: {now === '' ? <em>empty</em> : now}</p>
      {draft === undefined ? (
        <p style={{ margin: '0.25rem 0 0', color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
          <strong style={{ fontWeight: 600 }}>{suggestion.value}</strong>
        </p>
      ) : (
        <Box
          aria-label={name}
          value={draft}
          rows={suggestion.kind === 'title' ? undefined : 3}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          style={box}
        />
      )}
      {canDecide && (
        <div style={buttons}>
          <Button
            size="sm"
            variant="primary"
            disabled={decisions.busy}
            onClick={() => void decisions.accept(acceptingOf(suggestion, draft))}
          >
            Accept
          </Button>
          {draft === undefined ? (
            <>
              <Button
                size="sm"
                disabled={decisions.busy}
                onClick={() => {
                  setDraft(suggestion.value);
                }}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={decisions.busy}
                onClick={() => void decisions.reject(suggestion)}
              >
                Reject
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={decisions.busy}
              onClick={() => {
                setDraft(undefined);
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/** A decided suggestion: ticked or struck through, with who decided and when. */
function Decided({ suggestion, language }: Pick<RowProps, 'suggestion' | 'language'>) {
  const accepted = suggestion.state === 'accepted';
  return (
    <>
      <p
        style={{
          margin: '0.25rem 0 0',
          display: 'flex',
          gap: '0.375rem',
          whiteSpace: 'pre-wrap',
          color: accepted ? 'var(--ink)' : 'var(--ink-3)',
        }}
      >
        {accepted ? <Tick /> : null}
        {accepted ? <span>{suggestion.value}</span> : <del>{suggestion.value}</del>}
      </p>
      <p style={{ ...quiet, marginTop: '0.125rem' }}>{decidedLine(suggestion, language)}</p>
    </>
  );
}

/** One suggestion's row. */
export function SuggestionRow(props: RowProps) {
  const name = kindNames[props.suggestion.kind];
  const madeFrom = props.suggestion.versionNumber;
  return (
    <li
      aria-label={name}
      style={{ padding: '0.625rem 0.75rem', borderTop: '1px solid var(--line)' }}
    >
      <span style={label}>{name}</span>
      {madeFrom !== props.currentVersion && (
        <span style={quiet}> · Made from version {madeFrom}</span>
      )}
      {props.suggestion.state === 'suggested' ? <Waiting {...props} /> : <Decided {...props} />}
    </li>
  );
}
