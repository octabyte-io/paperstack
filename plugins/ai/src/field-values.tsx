// How AI's "AI suggestions" section shows and edits a field value of each type it suggests one
// value for, one view per type, the way the field shows it on the document page: text as is; a
// number with commas between thousands and its decimals as saved (`4250.00` as `4,250.00`); a date
// in the person's language, worded in UTC so no time zone moves it a day; a date and time in the
// person's language on their own clock, a zone-less one followed by "(your time)" (see
// `moment-value.ts`); Yes or No; a link as the Fields card draws it, opening in a new tab without
// handing the other site PaperStack or the address it came from (a value that isn't an `http` or
// `https` address is plain text). Edit opens the type's own input holding the value: a text box, a
// number box (a decimal keyboard on a phone), a date picker, a date and time picker, a link box, or
// a Yes/No choice. Values are always plain text, never HTML. Styled inline on the app's colour
// variables, as the app's Tailwind build never sees this file.
import type { CSSProperties, ReactNode } from 'react';

import { shownMoment } from './moment-value.js';

/** A field type as the section is told it. */
type Type = string;

/** Commas between the thousands of a plain decimal: `-1234.50` to `-1,234.50`. */
function grouped(value: string): string {
  const parts = /^(-?)(\d+)(\.\d+)?$/u.exec(value);
  if (!parts) return value;
  const [, minus = '', whole = '', decimals = ''] = parts;
  return `${minus}${whole.replace(/\B(?=(?:\d{3})+$)/gu, ',')}${decimals}`;
}

/** A plain day (`2026-10-20`) in `language`, medium style; as is when it isn't one. */
function shownDay(value: string, language: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!parts) return value;
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number];
  const at = new Date(Date.UTC(year, month - 1, day));
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(at);
}

const webAddress = /^https?:\/\//iu;

/** A link value as the Fields card draws it; plain text when it isn't a web address. */
function shownLink(value: string): ReactNode {
  if (!webAddress.test(value)) return value;
  return (
    <a
      href={value}
      target="_blank"
      rel="noopener noreferrer"
      title={value}
      style={{ color: 'var(--accent)', overflowWrap: 'anywhere' }}
    >
      {value}
    </a>
  );
}

/** What a value input is told: its field, the draft it holds, and how it is marked. */
interface ValueInputProps {
  readonly type: Type;
  readonly name: string;
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  /** The id of the message under the input refusing its value; undefined when there is none. */
  readonly messageId: string | undefined;
  readonly style: CSSProperties;
}

/** An input box of HTML type `type`, with the phone keyboard `inputMode`. */
const boxOf = (type: string, inputMode?: 'decimal' | 'url') =>
  function Box({ name, draft, setDraft, messageId, style }: ValueInputProps) {
    return (
      <input
        type={type}
        inputMode={inputMode}
        aria-label={name}
        aria-invalid={messageId !== undefined}
        aria-describedby={messageId}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        style={style}
      />
    );
  };

/** A Yes/No choice holding `draft`, `true` or `false`. */
function YesNoChoice({ name, draft, setDraft, messageId }: ValueInputProps) {
  const choice: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '0.25rem' };
  return (
    <div
      role="radiogroup"
      aria-label={name}
      aria-describedby={messageId}
      style={{ display: 'flex', gap: '1rem', marginTop: '0.25rem', color: 'var(--ink)' }}
    >
      {(['true', 'false'] as const).map((answer) => (
        <label key={answer} style={choice}>
          <input
            type="radio"
            name={name}
            checked={draft === answer}
            onChange={() => {
              setDraft(answer);
            }}
          />
          {answer === 'true' ? 'Yes' : 'No'}
        </label>
      ))}
    </div>
  );
}

/** How the section shows a value of one type, and the input Edit opens for it. */
interface TypeView {
  readonly shown: (value: string, language: string) => ReactNode;
  readonly Input: (props: ValueInputProps) => ReactNode;
}

const textBox = boxOf('text');

/** The view of a text value, and of any type the section doesn't know. */
const textView: TypeView = { shown: (value) => value, Input: textBox };

const views: Readonly<Record<string, TypeView>> = {
  text: textView,
  number: { shown: grouped, Input: boxOf('text', 'decimal') },
  date: { shown: shownDay, Input: boxOf('date') },
  date_time: { shown: shownMoment, Input: boxOf('datetime-local') },
  link: { shown: shownLink, Input: boxOf('url', 'url') },
  yes_no: { shown: (value) => (value === 'true' ? 'Yes' : 'No'), Input: YesNoChoice },
};

const viewOf = (type: Type): TypeView =>
  (Object.hasOwn(views, type) ? views[type] : undefined) ?? textView;

/** Value `value` of a field of `type`, shown as above, for a person reading `language`. */
export function FieldValue({
  type,
  value,
  language,
}: {
  readonly type: Type;
  readonly value: string;
  readonly language: string;
}) {
  return viewOf(type).shown(value, language);
}

/** The Edit input of a field of `type`, holding `draft`. */
export function ValueInput(props: ValueInputProps) {
  const { Input } = viewOf(props.type);
  return <Input {...props} />;
}
