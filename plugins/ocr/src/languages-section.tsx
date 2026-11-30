// OCR's "Languages on this server" box on its page under Settings → Plugins, for the Owner and
// Admins (ADR 0109): an amber line per ticked language that isn't installed, the installed
// languages as small grey chips tagged Built in or Added, how to add one, and a quiet line per file
// that isn't a known language, all from the `languages` call (see `languages-call.ts`). It reads
// only saved settings, on the server: PaperStack draws it afresh after each Save of the form, so an
// unsaved tick never changes it. No buttons. A solid box on the page's own colour variables, so
// light, dark and system mode follow (the app's Tailwind build never sees this file).
import {
  Alert,
  type CallOutcome,
  Pill,
  type SettingsSectionProps,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useEffect, useState } from 'react';

import type { InstalledLanguage, Languages } from './languages-call.js';
import { isRecord } from './use-ocr-status.js';

const isNamed = (value: unknown): value is { code: string; name: string } =>
  isRecord(value) && typeof value['code'] === 'string' && typeof value['name'] === 'string';

const isInstalled = (value: unknown): value is InstalledLanguage =>
  isNamed(value) &&
  ((value as Record<string, unknown>)['kind'] === 'built_in' ||
    (value as Record<string, unknown>)['kind'] === 'added');

/** Whether `answer` has the shape of {@link Languages}. */
const isLanguages = (answer: unknown): answer is Languages =>
  isRecord(answer) &&
  Array.isArray(answer['installed']) &&
  answer['installed'].every(isInstalled) &&
  Array.isArray(answer['unknownFiles']) &&
  answer['unknownFiles'].every((name) => typeof name === 'string') &&
  Array.isArray(answer['missing']) &&
  answer['missing'].every(isNamed);

/** What the box shows of the call: nothing yet, its answer, or that it couldn't load. */
type Shown = { kind: 'asking' } | { kind: 'answered'; languages: Languages } | { kind: 'failed' };

const shownOf = (outcome: CallOutcome): Shown =>
  outcome.ok && isLanguages(outcome.answer)
    ? { kind: 'answered', languages: outcome.answer }
    : { kind: 'failed' };

/** Asks the `languages` call once, when the box opens. */
function useLanguages(call: SettingsSectionProps['call']): Shown {
  const [shown, setShown] = useState<Shown>({ kind: 'asking' });
  useEffect(() => {
    let gone = false;
    void call('languages', null).then((outcome) => {
      if (!gone) setShown(shownOf(outcome));
    });
    return () => {
      gone = true;
    };
  }, [call]);
  return shown;
}

const box: CSSProperties = { padding: '0.625rem 0.75rem', display: 'grid', gap: '0.625rem' };
const quiet: CSSProperties = { margin: 0, fontSize: '0.75rem', color: 'var(--ink-3)' };
const plain: CSSProperties = { margin: 0, fontSize: '0.8125rem', color: 'var(--ink-2)' };
const chipList: CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.375rem',
};
const codeStyle: CSSProperties = { fontFamily: 'var(--font-mono, monospace)', color: 'var(--ink)' };

const kindWords = { built_in: 'Built in', added: 'Added' } as const;

/** One installed language: its plain name, tagged quietly Built in or Added. */
function Chip({ language }: { language: InstalledLanguage }) {
  return (
    <li>
      <Pill tone="neutral">
        {language.name}
        <span style={{ color: 'var(--ink-3)' }}> · {kindWords[language.kind]}</span>
      </Pill>
    </li>
  );
}

export function LanguagesSection({ call }: SettingsSectionProps) {
  const shown = useLanguages(call);
  if (shown.kind === 'asking') return <p style={{ ...quiet, ...box }}>Checking…</p>;
  if (shown.kind === 'failed') return <p style={{ ...quiet, ...box }}>Couldn’t load</p>;
  const { installed, unknownFiles, missing } = shown.languages;
  return (
    <div style={box}>
      {missing.map(({ code, name }) => (
        <Alert
          key={code}
          tone="warning"
          title={`${name} is ticked but isn’t installed on this server.`}
        >
          {' '}
          Documents will fail to read until you add it.
        </Alert>
      ))}
      <ul aria-label="Installed languages" style={chipList}>
        {installed.map((language) => (
          <Chip key={language.code} language={language} />
        ))}
      </ul>
      <p style={plain}>
        To add a language, copy its <code style={codeStyle}>.traineddata</code> file into the{' '}
        <code style={codeStyle}>ocr-languages</code> folder and restart the worker
      </p>
      {unknownFiles.map((file) => (
        <p key={file} style={quiet}>
          Not a known language, can’t be ticked: {file}
        </p>
      ))}
    </div>
  );
}
