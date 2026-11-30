// OCR's plugin UI file: its "OCR" section in a document's details panel, under Tags, showing the
// OCR status of the document's current version (see `use-ocr-status.tsx` for how it keeps up) and
// the words OCR read, with "Copy text" (see `use-plugin-text.tsx` for when they are read), and "Run
// OCR" for people who may edit it.
// OCR is an official plugin, so PaperStack draws it natively in its own solid card. It draws only
// with the SDK's promised Frost components and styles the rest inline on the app's colour
// variables, so light, dark and system mode follow: the app's Tailwind build never sees this file.
import {
  Alert,
  Button,
  copyText,
  defineUI,
  Pill,
  type SectionProps,
  TextButton,
  toast,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, type ReactNode, useRef, useState } from 'react';

import { LanguagesSection } from './languages-section.js';
import { languageNames } from './manifest-language-names.js';
import type { OcrStatusValue } from './status-codes.js';
import {
  exactTime,
  failedSentence,
  languagesLine,
  noteSentence,
  pagesLine,
  skippedSentence,
  timeAgo,
} from './status-sentences.js';
import { isBusy, isOcrStatus, type OcrStatus, useOcrStatus } from './use-ocr-status.js';
import { usePluginText, type Words } from './use-plugin-text.js';

const box: CSSProperties = { padding: '0.625rem 0.75rem', display: 'grid', gap: '0.5rem' };
const plain: CSSProperties = { margin: 0, color: 'var(--ink-2)' };
const quiet: CSSProperties = { margin: 0, fontSize: '0.75rem', color: 'var(--ink-3)' };

/** The pill's word and tone for each status but Failed, which is a red alert instead. */
const pills = {
  not_read: { word: 'Not read yet', tone: 'neutral' },
  waiting: { word: 'Waiting', tone: 'accent' },
  reading: { word: 'Reading…', tone: 'accent' },
  done: { word: 'Done', tone: 'success' },
  skipped: { word: 'Skipped', tone: 'neutral' },
} as const satisfies Record<Exclude<OcrStatusValue, 'failed'>, { word: string; tone: string }>;

/** A small turning circle, for Reading…: SVG's own animation, as no stylesheet of ours is here. */
function Spinner() {
  return (
    <svg aria-hidden width="10" height="10" viewBox="0 0 10 10">
      <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeOpacity="0.3" />
      <path d="M5 1a4 4 0 0 1 4 4" fill="none" stroke="currentColor" strokeLinecap="round">
        <animateTransform
          attributeName="transform"
          type="rotate"
          from="0 5 5"
          to="360 5 5"
          dur="0.8s"
          repeatCount="indefinite"
        />
      </path>
    </svg>
  );
}

/** Done's detail: "English · 12 pages · 2 min. ago", the exact time on hover, words or none. */
function DoneDetail({ status, language }: { status: OcrStatus; language: string }) {
  const finished = status.finishedAt ?? status.at;
  const parts = [
    status.languages.length > 0 ? languagesLine(status.languages, languageNames) : undefined,
    status.pages !== null && status.pages > 1 ? pagesLine(status.pages, language) : undefined,
  ].filter((part) => part !== undefined);
  const at = finished === null ? undefined : new Date(finished);
  return (
    <span style={quiet}>
      {parts.map((part) => `${part} · `).join('')}
      {at !== undefined && (
        <time dateTime={at.toISOString()} title={exactTime(at, language)}>
          {timeAgo(at, new Date(), language)}
        </time>
      )}
      {!status.hasText && ' · No words found'}
    </span>
  );
}

/** "3 Mar 2026"-like: the day the kept words were saved, in `language`. */
const savedDay = (savedAt: string, language: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(savedAt));

/**
 * The status line, a pill and its detail, and the plain line under it when there is one. A failed
 * read is a red alert instead, saying when the words still shown were read, if any are.
 */
function StatusLine({
  status,
  words,
  language,
}: {
  status: OcrStatus;
  words: Words;
  language: string;
}) {
  if (status.status === 'failed') {
    return (
      <Alert title="Failed">
        {failedSentence(status.reason, {
          missing: status.missingLanguages,
          names: languageNames,
          language,
        })}
        {words.kind === 'shown' && (
          <span style={{ display: 'block' }}>
            Showing the text from the last read, {savedDay(words.savedAt, language)}
          </span>
        )}
      </Alert>
    );
  }
  const pill = pills[status.status];
  const note =
    status.status === 'done' && status.note !== null
      ? noteSentence(status.note, language)
      : undefined;
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
        <Pill tone={pill.tone}>
          {status.status === 'reading' && <Spinner />}
          {pill.word}
        </Pill>
        {status.status === 'done' && <DoneDetail status={status} language={language} />}
      </div>
      {status.status === 'skipped' && <p style={plain}>{skippedSentence(status.reason)}</p>}
      {note !== undefined && <p style={plain}>{note}</p>}
    </>
  );
}

/** "Couldn't load OCR status." (or `what` else) with "Try again". */
function Trouble({ what = 'OCR status', onRetry }: { what?: string; onRetry: () => void }) {
  return (
    <p style={{ ...quiet, display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
      Couldn’t load {what}.<TextButton onClick={onRetry}>Try again</TextButton>
    </p>
  );
}

/** About 12 lines of text: the box's height before it scrolls. */
const textBox: CSSProperties = {
  margin: 0,
  maxHeight: '18rem',
  overflowY: 'auto',
  padding: '0.5rem 0.625rem',
  border: '1px solid var(--line)',
  borderRadius: '0.5rem',
  background: 'var(--surface-2)',
  color: 'var(--ink)',
  fontSize: '0.8125rem',
  lineHeight: '1.5rem',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  scrollbarWidth: 'thin',
};

/** The words OCR read, whole, in a box that scrolls and can be focused to scroll with the keys. */
function TextBox({ text, cut }: { text: string; cut: boolean }) {
  return (
    <div style={{ display: 'grid', gap: '0.25rem' }}>
      <div role="region" aria-label="Words OCR read" tabIndex={0} style={textBox}>
        {text}
      </div>
      {cut && <p style={quiet}>Only the first part of the text was kept</p>}
    </div>
  );
}

/** Two sheets, one over the other: a copy icon drawn here, as no icon set comes with the SDK. */
function CopyIcon() {
  return (
    <svg
      aria-hidden
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

/** A frame with corner marks around lines of text: a scan icon drawn here, as for Copy. */
function ScanIcon() {
  return (
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="M7 8h8M7 12h10M7 16h6" />
    </svg>
  );
}

/**
 * "Run OCR" (for Not read yet and Skipped) or "Run OCR again" (for Done and Failed), greyed while
 * a read waits or runs.
 */
function RunButton({ status, onPress }: { status: OcrStatus; onPress: () => void }) {
  const again = status.status === 'done' || status.status === 'failed';
  return (
    <Button
      size="sm"
      disabled={isBusy(status)}
      onClick={onPress}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', marginLeft: 'auto' }}
    >
      <ScanIcon />
      {again ? 'Run OCR again' : 'Run OCR'}
    </Button>
  );
}

/**
 * The footer row under a top border, drawn only when it holds something: "Copy text" on the left
 * when there are words, "Run OCR" on the right when `run` is given.
 */
function Footer({ text, run }: { text: string | undefined; run: ReactNode }) {
  if (text === undefined && run === undefined) return null;
  return (
    <footer
      style={{
        display: 'flex',
        flexWrap: 'nowrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.5rem',
        borderTop: '1px solid var(--line)',
        margin: '0 -0.75rem',
        padding: '0.5rem 0.75rem 0',
      }}
    >
      {text !== undefined && (
        <TextButton
          onClick={() => void copyText(text)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
        >
          <CopyIcon />
          Copy text
        </TextButton>
      )}
      {run}
    </footer>
  );
}

/** Grey lines while the status first loads, as PaperStack's own sections show. */
function Loading() {
  const bar = (width: string): CSSProperties => ({
    height: '0.75rem',
    width,
    borderRadius: '0.25rem',
    background: 'var(--hover)',
  });
  return (
    <div aria-label="Loading" style={box}>
      <div style={bar('75%')} />
      <div style={bar('50%')} />
    </div>
  );
}

/**
 * "Run OCR" pressed: shows Waiting at once and asks for the read, ignoring more presses until the
 * call answers, then shows its answer, or as a toast why it was refused, changing nothing.
 */
function useRunOcr(
  call: SectionProps['call'],
  refresh: SectionProps['refresh'],
  show: (status: OcrStatus) => void,
) {
  const pressing = useRef(false);
  const [busy, setBusy] = useState(false);
  const press = async (status: OcrStatus) => {
    if (pressing.current) return;
    pressing.current = true;
    setBusy(true);
    show({ ...status, status: 'waiting', reason: null });
    const outcome = await call('run-ocr', null);
    pressing.current = false;
    setBusy(false);
    if (outcome.ok && isOcrStatus(outcome.answer)) {
      show(outcome.answer);
      refresh();
    } else {
      show(status);
      toast(outcome.ok ? 'Couldn’t run OCR.' : outcome.message, { tone: 'error' });
    }
  };
  return { busy, press: (status: OcrStatus) => void press(status) };
}

function OcrSection({ document, person, can, call, api, refresh, plugin }: SectionProps) {
  const { shown, retry, show } = useOcrStatus(call, document);
  const status = shown.kind === 'shown' ? shown.status : undefined;
  const { words, reload } = usePluginText(api, plugin.name, document, status);
  const run = useRunOcr(call, refresh, show);
  if (shown.kind === 'loading') return <Loading />;
  const runButton =
    status !== undefined && status.canRun && can('documents.edit') ? (
      <RunButton
        status={run.busy ? { ...status, status: 'waiting' } : status}
        onPress={() => {
          run.press(status);
        }}
      />
    ) : undefined;
  return (
    <div style={box}>
      {shown.kind === 'failed' ? (
        <Trouble onRetry={retry} />
      ) : (
        <>
          <StatusLine status={shown.status} words={words} language={person.language} />
          {shown.troubled && <Trouble onRetry={retry} />}
          {words.kind === 'shown' && <TextBox text={words.text} cut={words.cut} />}
          {words.kind === 'failed' && <Trouble what="the text" onRetry={reload} />}
          <Footer text={words.kind === 'shown' ? words.text : undefined} run={runButton} />
        </>
      )}
    </div>
  );
}

export default defineUI({
  sections: { ocr: OcrSection },
  settingsSections: { languages: LanguagesSection },
});
