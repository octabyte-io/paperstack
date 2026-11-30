// AI's "AI suggestions" section in a document's details panel, under Tags, for everyone who may see
// the document: one solid card with a row per AI suggestion (see `suggestion-row.tsx`), each
// waiting one with Accept, Edit and Reject for people who may edit the document, then a Tags row
// of the tag suggestions as chips, each waiting one with ✓ and ×, and the tags added and not added
// (see `tag-chips.tsx`), each single tag decision followed by a note with Undo (see
// `undo-note.tsx`), then a Fields block of the field value suggestions (see `field-rows.tsx`); its
// footer names who answered, how the run started and when, beside "Accept all" while two or more
// suggestions wait, which takes the title, the description, every waiting tag and every field
// value for a field still empty, then sums up in one note what it couldn't take. Once AI filled
// values in itself, a "Filled in automatically" card lists them above it, with Undo and Undo all
// for people who may edit the document (see `filled-card.tsx` and `use-undo-fills.tsx`),
// with the footer's byline, under its heading, and the card of suggestions under "Waiting for you".
// Otherwise one plain line: all four AI features are off (shown above earlier suggestions too,
// with no button then), AI isn't set up yet, the run failed (with its message, and an "Open AI settings"
// link on a settings problem for Owners and Admins), the current version has no
// words yet and waits on OCR (no spinner, no button; also above an older version's suggestions),
// it is working on it, or there are no suggestions yet. Whenever no run is waiting or running and
// the current version has words, people who may edit the document get a full-width "Suggest with
// AI" button ("Suggest again" once the document has had a run: above its suggestions, under "More
// words were read since these suggestions were made" once the current version's done run had
// newer words, or under a failed run's reason; a Viewer sees neither), which runs the `suggest`
// call and shows "Working on it…" at once, the waiting suggestions still shown until the new
// answer replaces them, or its refusal plainly; others get a quiet line. The card's footer says
// how its run started: "on upload", or "asked by" who pressed "Suggest". Drawn only with the
// SDK's Frost components and inline styles on the app's colour variables, so light, dark and
// system mode follow (the app's Tailwind build never sees this file), and narrow enough for the
// floating details panel on a phone. Each row made from a version no longer current says "Made
// from version N", and the card stays shown under the current version's state line (no words
// yet, working on it, or its run failed), Accept and Reject still working. A document moved to
// the trash, or hidden from plugins, while the section is open (PaperStack then answers it as
// gone either way) keeps its rows shown read-only, with no buttons, asking to restore it first,
// or saying it can no longer be edited.
import { Alert, Button, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, type ReactNode, useCallback, useRef, useState } from 'react';

import { FieldsRow } from './field-rows.js';
import { CardHeading, FilledCard } from './filled-card.js';
import { type EndedRun, endedRunOf } from './run-reasons.js';
import { quiet } from './quiet.js';
import { allOffWords, notSetUpWords } from './setup.js';
import { acceptingOf, SuggestionRow } from './suggestion-row.js';
import { TagsRow } from './tag-chips.js';
import { timeAgo } from './time-ago.js';
import { UndoNoteToast } from './undo-note.js';
import { cantEdit, documentGone } from './decision-steps.js';
import { inTrash } from './in-trash.js';
import { useDecisions } from './use-decisions.js';
import { lookingFrom } from './moment-value.js';
import { isSuggestions, isWorking, type Suggestions, useSuggestions } from './use-suggestions.js';

const card: CSSProperties = {
  border: '1px solid var(--line)',
  borderRadius: '0.5rem',
  background: 'var(--surface)',
  fontSize: '0.875rem',
  overflowWrap: 'anywhere',
};
const line: CSSProperties = {
  ...card,
  margin: 0,
  padding: '0.625rem 0.75rem',
  color: 'var(--ink-2)',
};
const footer: CSSProperties = {
  ...quiet,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '0.5rem',
  padding: '0.5rem 0.75rem',
  borderTop: '1px solid var(--line)',
};

/** Three dots that light up in turn: SVG's own animation, as no stylesheet of ours is here. */
function Dots() {
  return (
    <svg aria-hidden width="16" height="6" viewBox="0 0 16 6" fill="currentColor">
      {[3, 8, 13].map((x, index) => (
        <circle key={x} cx={x} cy="3" r="1.5" opacity="0.3">
          <animate
            attributeName="opacity"
            values="0.3;1;0.3"
            dur="1.2s"
            begin={`${String(index * 0.2)}s`}
            repeatCount="indefinite"
          />
        </circle>
      ))}
    </svg>
  );
}

/** How many suggestions "Accept all" would take in `shown`: waiting ones, field values for empty fields. */
const waitingCount = (shown: Suggestions) =>
  [
    ...shown.suggestions,
    ...shown.tags,
    ...(shown.fields ?? []).filter((field) => field.now === null),
  ].filter((each) => each.state === 'suggested').length;

/** Whether `shown` has any suggestion to show, a tag's or a field value's among them. */
const hasSuggestions = (shown: Suggestions) =>
  shown.suggestions.length > 0 || shown.tags.length > 0 || (shown.fields ?? []).length > 0;

/** Whether `shown` has any row to show: a suggestion, or a value AI filled in itself. */
const hasRows = (shown: Suggestions) => hasSuggestions(shown) || (shown.filled ?? []).length > 0;

/**
 * How `run` started, as the card's footer says it: "asked by" who pressed "Suggest" ("you" to
 * them), or "on upload"; nothing when the answer doesn't say.
 */
function startedOf(run: NonNullable<Suggestions['run']>): string | undefined {
  const { askedBy } = run;
  if (askedBy) return `asked by ${askedBy.you ? 'you' : (askedBy.name ?? 'someone')}`;
  return run.startedHow === 'upload' ? 'on upload' : undefined;
}

/**
 * What the card is told: the answer shown, how to show a decision's answer, the section's props,
 * and whether it is read-only.
 */
interface CardProps {
  readonly shown: Suggestions;
  readonly show: (answer: Suggestions) => void;
  readonly props: SectionProps;
  /** Why the rows show only, with no buttons: the document went out of reach meanwhile. */
  readonly readOnly?: string;
}

/** Asked to restore the document first, once it went to the trash meanwhile. */
const restoreFirst = 'Restore the document to accept or reject suggestions.';

/**
 * The card of suggestions, with who answered and when in its footer, beside "Accept all" while
 * two or more wait. People who may not edit the document get no buttons, and a line saying who decides.
 */
function Card({ shown: answered, show, props, readOnly }: CardProps) {
  const decisions = useDecisions(props, answered, show);
  const { shown } = decisions;
  const [drafts, setDrafts] = useState<Readonly<Record<string, string | undefined>>>({});
  const canDecide = props.can('documents.edit') && readOnly === undefined;
  const { language } = props.person;
  const waiting = shown.suggestions.filter((each) => each.state === 'suggested');
  const rowsWaiting = [...shown.tags, ...(shown.fields ?? [])].some(
    (each) => each.state === 'suggested',
  );
  // When the latest run answered, and how it started: one still working or that failed made none
  // of these rows.
  const done = shown.run?.state === 'done' ? shown.run : undefined;
  const at = done === undefined ? undefined : (done.finishedAt ?? done.startedAt);
  const how = done === undefined ? undefined : startedOf(done);
  const filled = shown.filled ?? [];
  const acceptAll = canDecide && waitingCount(shown) >= 2 && (
    <Button
      size="sm"
      variant="primary"
      disabled={decisions.busy}
      onClick={() =>
        void decisions.acceptAll(
          waiting.map((each) => acceptingOf(each, drafts[each.id])),
          drafts,
        )
      }
    >
      Accept all
    </Button>
  );
  const byline = (
    <span>
      {shown.provider}
      {how !== undefined && ` · ${how}`}
      {at !== undefined && (
        <>
          {' · '}
          <time dateTime={at}>{timeAgo(at, language)}</time>
        </>
      )}
    </span>
  );
  // With values filled in, the byline goes under their card, the waiting card keeping Accept all.
  const waitingFooter = filled.length === 0 ? byline : undefined;
  return (
    <div style={{ display: 'grid', gap: '0.5rem' }}>
      {filled.length > 0 && (
        <FilledCard
          filled={filled}
          card={card}
          footer={<footer style={footer}>{byline}</footer>}
          language={language}
          undoing={canDecide ? decisions : undefined}
        />
      )}
      {filled.length > 0 && hasSuggestions(shown) && <CardHeading>Waiting for you</CardHeading>}
      {hasSuggestions(shown) && (
        <div style={card}>
          <ul style={{ listStyle: 'none', margin: '0 0 -1px', padding: 0, marginTop: '-1px' }}>
            {shown.suggestions.map((suggestion) => (
              <SuggestionRow
                key={suggestion.id}
                suggestion={suggestion}
                now={shown.now[suggestion.kind]}
                currentVersion={shown.versionNumber}
                language={language}
                canDecide={canDecide}
                decisions={decisions}
                draft={drafts[suggestion.id]}
                setDraft={(draft) => {
                  setDrafts((before) => ({ ...before, [suggestion.id]: draft }));
                }}
              />
            ))}
            <TagsRow tags={shown.tags} canDecide={canDecide} decisions={decisions} />
            <FieldsRow
              fields={shown.fields ?? []}
              currentVersion={shown.versionNumber}
              language={language}
              canDecide={canDecide}
              decisions={decisions}
              call={props.call}
              drafts={drafts}
              setDraft={(id, draft) => {
                setDrafts((before) => ({ ...before, [id]: draft }));
              }}
            />
          </ul>
          {(acceptAll !== false || waitingFooter !== undefined) && (
            <footer style={footer}>
              {acceptAll}
              {waitingFooter}
            </footer>
          )}
        </div>
      )}
      {readOnly !== undefined && <Alert tone="info" title={readOnly} />}
      {!canDecide && readOnly === undefined && filled.length > 0 && (
        <p style={quiet}>
          People who can edit this document accept, reject or undo what the AI did.
        </p>
      )}
      {!canDecide &&
        readOnly === undefined &&
        filled.length === 0 &&
        (waiting.length > 0 || rowsWaiting) && (
          <p style={quiet}>People who can edit this document accept or reject suggestions.</p>
        )}
      {decisions.problem !== undefined && readOnly === undefined && (
        <Alert tone="danger" title={decisions.problem} />
      )}
      {readOnly === undefined && (
        <UndoNoteToast note={decisions.note} onClose={decisions.closeNote} />
      )}
    </div>
  );
}

/** The change calls a decision records with: refused as gone too for someone who may no longer edit. */
const recording = new Set(['decide', 'undo']);

/** Where an Owner or Admin fixes AI's settings: Settings → Plugins, where AI's details open. */
const settingsAddress = '/settings/plugins';

/**
 * A run that ended with nothing to show: its plain message, and on a settings problem a link to
 * the settings for those who may change them.
 */
function Ended({ ended, maySetUp }: { ended: EndedRun; maySetUp: boolean }) {
  if (!ended.checkSettings || !maySetUp) return <Alert tone="warning" title={ended.line} />;
  return (
    <Alert tone="warning" title={ended.line}>
      <a href={settingsAddress} style={{ color: 'var(--accent)', fontWeight: 500 }}>
        Open AI settings
      </a>
    </Alert>
  );
}

/**
 * The current version has no words yet: AI starts by itself once OCR reads it, so no spinner and
 * no button, the same for everyone. It points to the OCR section below (sections go by plugin name),
 * which shows how OCR is going.
 */
function NoWordsYet() {
  return (
    <Alert tone="info" title="No words yet.">
      The AI starts by itself when OCR reads this file. The OCR section below shows how it’s going.
    </Alert>
  );
}

/**
 * The current version's run is done, and newer words were read since (OCR's later pages, say):
 * nothing runs again by itself, so editors may ask again (ADR 0124).
 */
function NewerWords() {
  return <Alert tone="info" title="More words were read since these suggestions were made." />;
}

/** A run is waiting or running: "Working on it…", with three dots lighting up in turn. */
function Working() {
  return (
    <p role="status" style={{ ...line, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
      <Dots />
      Working on it…
    </p>
  );
}

/** "Suggest" pressed: what it is doing, and what it was refused with, if it was. */
interface Suggesting {
  readonly busy: boolean;
  readonly refusal: string | undefined;
  readonly press: () => void;
}

/**
 * "Suggest" pressed: runs the `suggest` call, ignoring more presses until it answers, then shows
 * its answer, or keeps what is shown and says why it was refused.
 */
function useSuggest(call: SectionProps['call'], show: (answer: Suggestions) => void): Suggesting {
  const pressing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const press = async () => {
    if (pressing.current) return;
    pressing.current = true;
    setBusy(true);
    setRefusal(undefined);
    const outcome = await call('suggest', lookingFrom());
    pressing.current = false;
    setBusy(false);
    if (outcome.ok && isSuggestions(outcome.answer)) show(outcome.answer);
    else setRefusal(outcome.ok ? 'Couldn’t ask AI for suggestions.' : outcome.message);
  };
  return { busy, refusal, press: () => void press() };
}

/**
 * `shown` above the full-width "Suggest with AI" button ("Suggest again" once the document has had
 * a run), and below it a refusal, plainly.
 */
function WithSuggest({
  shown,
  again,
  suggesting,
}: {
  shown?: ReactNode;
  again: boolean;
  suggesting: Suggesting;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      {shown}
      <Button
        variant="primary"
        disabled={suggesting.busy}
        onClick={suggesting.press}
        style={{ width: '100%', justifyContent: 'center' }}
      >
        {again ? 'Suggest again' : 'Suggest with AI'}
      </Button>
      {suggesting.refusal !== undefined && <Alert tone="warning" title={suggesting.refusal} />}
    </div>
  );
}

/** A line about AI's settings, `words`: what is so, and how an Owner or Admin changes it. */
function SettingsLine({ words }: { words: { readonly said: string; readonly fix: string } }) {
  return (
    <Alert tone="info" title={words.said}>
      {words.fix}
    </Alert>
  );
}

/**
 * The line shown above suggestions already there: all four features Off; or, for suggestions
 * from an older version, where the current version's run stands: no words yet, working on it, or
 * failed (`ended`); nothing once it is done.
 */
function stateAbove(shown: Suggestions, ended: EndedRun | undefined, props: SectionProps) {
  if (shown.allOff === true) return <SettingsLine words={allOffWords} />;
  if (shown.noWordsYet) return <NoWordsYet />;
  if (isWorking(shown)) return <Working />;
  if (ended) return <Ended ended={ended} maySetUp={props.can('plugins.manage')} />;
  return undefined;
}

/**
 * Whether "Suggest again" is offered above suggestions shown: the current version has words and
 * no run is waiting or running. Its new answer replaces the waiting ones only as it arrives.
 */
const offersSuggest = (shown: Suggestions) => !shown.noWordsYet && !isWorking(shown);

/** What the section shows once the call has answered. */
function Answered({
  shown,
  show,
  props,
  suggesting,
}: CardProps & {
  /** "Suggest", for people who may edit the document; nothing for others. */
  readonly suggesting: Suggesting | undefined;
}) {
  const ended = shown.run
    ? endedRunOf(shown.run.state, shown.run.reason, shown.run.model ?? null)
    : undefined;
  if (hasRows(shown)) {
    const state = stateAbove(shown, ended, props);
    const above =
      suggesting !== undefined && offersSuggest(shown) ? (
        <WithSuggest
          shown={state ?? (shown.newerWords ? <NewerWords /> : undefined)}
          again
          suggesting={suggesting}
        />
      ) : (
        state
      );
    // The card keeps its place whether a line shows above it or not, so its decisions stay.
    return (
      <div style={{ display: 'grid', gap: '0.5rem' }}>
        {above}
        <Card shown={shown} show={show} props={props} />
      </div>
    );
  }
  if (shown.allOff === true) return <SettingsLine words={allOffWords} />;
  if (!shown.setUp) return <SettingsLine words={notSetUpWords} />;
  if (shown.noWordsYet) return <NoWordsYet />;
  if (ended) {
    const reason = <Ended ended={ended} maySetUp={props.can('plugins.manage')} />;
    if (suggesting === undefined) return reason;
    return <WithSuggest shown={reason} again suggesting={suggesting} />;
  }
  if (isWorking(shown)) return <Working />;
  if (suggesting !== undefined) {
    return (
      <WithSuggest
        shown={shown.newerWords ? <NewerWords /> : undefined}
        again={shown.run !== null}
        suggesting={suggesting}
      />
    );
  }
  return <p style={line}>No suggestions for this document yet.</p>;
}

/**
 * `call`, noting when PaperStack answers the document is gone (`document_not_found`) and why, as
 * the page shows no plugin section on a document in the trash or hidden from plugins: in the
 * trash, as the person sees it (asking to restore it first), else out of plugins' sight (it can no
 * longer be edited here). Someone who may not see the trash is asked to restore it. The `decide`
 * call is refused that way too for someone who may still see the document but no longer edit it,
 * so only the other calls tell (a refused decision asks `suggestions` again).
 */
function useNoticingGone({
  call,
  api,
  can,
  document,
}: Pick<SectionProps, 'call' | 'api' | 'can' | 'document'>) {
  const [gone, setGone] = useState<string>();
  // The latest props, so `call` stays the same one while only they change.
  const latest = useRef({ api, can, documentId: document.id });
  latest.current = { api, can, documentId: document.id };
  const noticing = useCallback<SectionProps['call']>(
    async (name, input) => {
      const outcome = await call(name, input);
      if (!outcome.ok && outcome.code === documentGone && !recording.has(name)) {
        const { api: now, can: may, documentId } = latest.current;
        setGone((await trashed(now, may, documentId)) ? restoreFirst : cantEdit);
      }
      return outcome;
    },
    [call],
  );
  return { gone, call: noticing };
}

/**
 * Whether document `documentId`, gone from the person's sight through the plugin, is in the trash:
 * so taken when they may not see the trash, or it can't be read.
 */
async function trashed(
  api: SectionProps['api'],
  can: SectionProps['can'],
  documentId: string,
): Promise<boolean> {
  if (!can('documents.delete')) return true;
  try {
    return await inTrash(api, documentId);
  } catch {
    return true;
  }
}

/** The "AI suggestions" section. */
export function SuggestionsSection(sectionProps: SectionProps) {
  const { gone, call } = useNoticingGone(sectionProps);
  const props = { ...sectionProps, call };
  const { shown, show } = useSuggestions(call, props.document);
  const suggesting = useSuggest(call, show);
  if (shown.kind === 'loading') return <p aria-label="Loading" style={line} />;
  if (shown.kind === 'failed') return <p style={line}>Couldn’t load the suggestions.</p>;
  if (gone !== undefined) {
    if (!hasRows(shown.suggestions)) return <Alert tone="info" title={gone} />;
    return <Card shown={shown.suggestions} show={show} props={props} readOnly={gone} />;
  }
  return (
    <Answered
      shown={shown.suggestions}
      show={show}
      props={props}
      suggesting={
        props.can('documents.edit') && shown.suggestions.allOff !== true ? suggesting : undefined
      }
    />
  );
}
