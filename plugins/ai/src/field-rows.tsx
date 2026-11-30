// The "Fields" block of AI's "AI suggestions" card, under the tag suggestions: one row per field
// value suggestion, waiting or decided, in the organization's field order. Each row names the
// field (its current name), then the document's value in it now struck through when there is one,
// an arrow, and the suggested value, each shown the way the field shows it (see `field-values.tsx`).
// People who may edit the document get Accept, Edit and Reject: Accept's tooltip (its label on a
// phone) says what it will do, "Use" for an empty field or "Replace" beside a value; Edit swaps the
// value for the field type's own input holding it, checked by the field's own rule before Accept
// writes it (the `check-value` call), the rule's message shown under the input when it doesn't
// fit. A select field's option is drawn as its coloured pill, and its Edit is a picker of the
// field's own options, needing no check. A multi-select field's options are pills too, beside
// options picked by hand only the ones it adds (see `multi-select-value.tsx`), Accept saying "Add"
// there, and its Edit a picker of several options. Decided rows keep a tick or a strike-through,
// with who decided and when. A date and time's Edit holds it on the person's own clock, and Accept
// sends a zone-less one in their zone (see `moment-value.ts`). Values and names are always plain text, never HTML. Styled inline on
// the app's colour variables, as the app's Tailwind build never sees this file.
import { Button, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useEffect, useId, useState } from 'react';

import { type RowKind, rowKindOf } from './field-row-kinds.js';
import { quiet } from './quiet.js';
import { decidedLine, label, Tick } from './suggestion-row.js';
import type { Decisions } from './use-decisions.js';
import { valueToAccept } from './use-field-decisions.js';
import type { ShownField } from './use-suggestions.js';

const row: CSSProperties = { padding: '0.5rem 0 0' };
const fieldName: CSSProperties = { ...quiet, fontWeight: 500, color: 'var(--ink-2)' };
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
};
const buttons: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.375rem',
  marginTop: '0.5rem',
};

/** A phone-wide screen, where a button has no tooltip to show, so its label says what it does. */
const phoneWide = '(max-width: 639px)';

/** The phone-wide query, where the browser can answer it. */
const mediaOf = () =>
  typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia(phoneWide) : null;

/** Whether the screen is phone-wide, kept up to date. */
function usePhone(): boolean {
  const [phone, setPhone] = useState(() => mediaOf()?.matches ?? false);
  useEffect(() => {
    const media = mediaOf();
    if (media === null) return undefined;
    const changed = () => {
      setPhone(media.matches);
    };
    media.addEventListener('change', changed);
    return () => {
      media.removeEventListener('change', changed);
    };
  }, []);
  return phone;
}

/** What a field row is told: its suggestion, and how deciding stands. */
interface FieldRowProps {
  readonly field: ShownField;
  readonly currentVersion: number;
  readonly language: string;
  readonly canDecide: boolean;
  readonly decisions: Decisions;
  readonly call: SectionProps['call'];
  /** The Edit box's text while it is open; undefined while closed. */
  readonly draft: string | undefined;
  readonly setDraft: (draft: string | undefined) => void;
}

/** The value the AI suggests, after the document's value now struck through and an arrow, if any. */
function Change({ kind, field, language }: { kind: RowKind; field: ShownField; language: string }) {
  const now = kind.now(field, language);
  return (
    <>
      {now !== null && (
        <>
          <del style={{ color: 'var(--ink-3)' }}>{now}</del>{' '}
          <span aria-hidden style={{ color: 'var(--ink-3)' }}>
            →
          </span>{' '}
        </>
      )}
      <strong style={{ fontWeight: 600 }}>{kind.suggested(field, language)}</strong>
    </>
  );
}

/** A waiting field suggestion: its change, and for people who may edit, its buttons or Edit box. */
function Waiting({ field, language, canDecide, decisions, call, draft, setDraft }: FieldRowProps) {
  const phone = usePhone();
  const messageId = useId();
  const [refused, setRefused] = useState<string>();
  const [checking, setChecking] = useState(false);
  const kind = rowKindOf(field);
  const busy = decisions.busy || checking;
  const effect = kind.effect(field);
  const nothingToAdd = draft !== undefined && kind.empty(field, draft);

  /** Accepts the suggestion, or the Edit box's text once its field's rule takes it. */
  const accept = async () => {
    setChecking(true);
    const toAccept = await valueToAccept(call, field, draft);
    setChecking(false);
    if ('problem' in toAccept) {
      setRefused(toAccept.problem);
      return;
    }
    setRefused(undefined);
    await decisions.acceptField(field, toAccept.value);
  };

  return (
    <>
      {draft === undefined ? (
        <p style={{ margin: '0.125rem 0 0', color: 'var(--ink)' }}>
          <Change kind={kind} field={field} language={language} />
        </p>
      ) : (
        <>
          <kind.Editor
            field={field}
            draft={draft}
            setDraft={(changed) => {
              setDraft(changed);
              setRefused(undefined);
            }}
            messageId={refused === undefined ? undefined : messageId}
            style={{ ...box, ...(refused === undefined ? {} : { borderColor: 'var(--danger)' }) }}
          />
          {refused !== undefined && (
            <p id={messageId} style={{ ...quiet, marginTop: '0.25rem', color: 'var(--danger)' }}>
              {refused}
            </p>
          )}
        </>
      )}
      {canDecide && (
        <div style={buttons}>
          <Button
            size="sm"
            variant="primary"
            title={effect}
            disabled={busy || nothingToAdd}
            onClick={() => void accept()}
          >
            {phone ? effect : 'Accept'}
          </Button>
          {draft === undefined ? (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setDraft(kind.draftOf(field));
                }}
              >
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void decisions.rejectField(field)}
              >
                Reject
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
                setRefused(undefined);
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

/** A decided field suggestion: ticked or struck through, with who decided and when. */
function Decided({ field, language }: Pick<FieldRowProps, 'field' | 'language'>) {
  const accepted = field.state === 'accepted';
  const shown = rowKindOf(field).shown(field, field.value, language);
  return (
    <>
      <p
        style={{
          margin: '0.125rem 0 0',
          display: 'flex',
          gap: '0.375rem',
          color: accepted ? 'var(--ink)' : 'var(--ink-3)',
        }}
      >
        {accepted ? <Tick /> : null}
        {accepted ? <span>{shown}</span> : <del>{shown}</del>}
      </p>
      <p style={{ ...quiet, marginTop: '0.125rem' }}>{decidedLine(field, language)}</p>
    </>
  );
}

/** One field suggestion's row. */
function FieldRow(props: FieldRowProps) {
  const madeFrom = props.field.versionNumber;
  return (
    <li aria-label={props.field.name} style={row}>
      <span style={fieldName}>{props.field.name}</span>
      {madeFrom !== props.currentVersion && (
        <span style={quiet}> · Made from version {madeFrom}</span>
      )}
      {props.field.state === 'suggested' ? <Waiting {...props} /> : <Decided {...props} />}
    </li>
  );
}

/** What the block is told: the field suggestions, and what each row needs, its draft apart. */
interface FieldsRowProps extends Omit<FieldRowProps, 'field' | 'draft' | 'setDraft'> {
  readonly fields: readonly ShownField[];
  readonly drafts: Readonly<Record<string, string | undefined>>;
  readonly setDraft: (id: string, draft: string | undefined) => void;
}

/** The "Fields" block: nothing when there are no field suggestions. */
export function FieldsRow({ fields, drafts, setDraft, ...rest }: FieldsRowProps) {
  if (fields.length === 0) return null;
  return (
    <li
      aria-label="Fields"
      style={{ padding: '0.625rem 0.75rem', borderTop: '1px solid var(--line)' }}
    >
      <span style={label}>Fields</span>
      <ul aria-label="Suggested field values" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {fields.map((field) => (
          <FieldRow
            key={field.id}
            field={field}
            {...rest}
            draft={drafts[field.id]}
            setDraft={(draft) => {
              setDraft(field.id, draft);
            }}
          />
        ))}
      </ul>
    </li>
  );
}
