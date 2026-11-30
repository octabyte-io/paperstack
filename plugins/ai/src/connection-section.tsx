// AI's "Connection" box on its page under Settings → Plugins, for the Owner and Admins (ADR 0109):
// one line saying whether AI is set up, with which provider and model, or "Not set up yet: …"
// naming the setting still missing, or that the AI does nothing while all four features are Off,
// from the `connection` call (see `connection-call.ts`); once set up, a "Test connection" button
// and the one plain line its `test-connection` call answers (see `test-connection-call.ts`). It
// reads only saved settings, on the server: PaperStack draws it afresh after each Save of the
// form. A solid box on the page's own colour variables, so light, dark and system mode follow (the
// app's Tailwind build never sees this file).
import {
  Button,
  type CallOutcome,
  type SettingsSectionProps,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { type CSSProperties, useCallback, useEffect, useState } from 'react';

import type { Connection, LastProblem } from './connection-call.js';
import type { TestedConnection } from './test-connection-call.js';
import { neededWords, providerNames } from './setup.js';
import { quiet } from './quiet.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` has the shape of a {@link LastProblem}. */
const isLastProblem = (value: unknown): value is LastProblem =>
  isRecord(value) && typeof value['line'] === 'string' && typeof value['at'] === 'string';

/** A {@link Connection} as an answer from an AI before the "Last problem" line may bring it. */
type Answered = Omit<Connection, 'lastProblem'> & { lastProblem?: LastProblem | null };

/** Whether `answer` has the shape of {@link Connection}, with or without its last problem. */
const isConnection = (answer: unknown): answer is Answered =>
  isRecord(answer) &&
  typeof answer['setUp'] === 'boolean' &&
  (answer['provider'] === 'openai' || answer['provider'] === 'other') &&
  typeof answer['model'] === 'string' &&
  (answer['missing'] === null ||
    answer['missing'] === 'apiKey' ||
    answer['missing'] === 'address') &&
  (answer['allOff'] === undefined || answer['allOff'] === true) &&
  (answer['lastProblem'] === undefined ||
    answer['lastProblem'] === null ||
    isLastProblem(answer['lastProblem']));

/** What the box shows of the call: nothing yet, its answer, or that it couldn't load. */
type Shown = { kind: 'asking' } | { kind: 'answered'; connection: Connection } | { kind: 'failed' };

const shownOf = (outcome: CallOutcome): Shown =>
  outcome.ok && isConnection(outcome.answer)
    ? {
        kind: 'answered',
        connection: { ...outcome.answer, lastProblem: outcome.answer.lastProblem ?? null },
      }
    : { kind: 'failed' };

/** Asks the `connection` call once, when the box opens. */
function useConnection(call: SettingsSectionProps['call']): Shown {
  const [shown, setShown] = useState<Shown>({ kind: 'asking' });
  useEffect(() => {
    // Once the box closes, a late answer is dropped.
    const box = { open: true };
    const ask = async () => {
      const outcome = await call('connection', null);
      if (box.open) setShown(shownOf(outcome));
    };
    void ask();
    return () => {
      box.open = false;
    };
  }, [call]);
  return shown;
}

const box: CSSProperties = { padding: '0.625rem 0.75rem' };
const lineStyle: CSSProperties = {
  margin: 0,
  display: 'flex',
  alignItems: 'baseline',
  gap: '0.5rem',
  fontSize: '0.8125rem',
  color: 'var(--ink-2)',
};
const strong: CSSProperties = { fontWeight: 600, color: 'var(--ink)' };

/** A small round mark in front of a line: green when all is well, amber until then. */
function Mark({ good }: { good: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        flex: 'none',
        width: '0.5rem',
        height: '0.5rem',
        borderRadius: '9999px',
        backgroundColor: good ? 'var(--success)' : 'var(--warning)',
      }}
    />
  );
}

/** The box's one line for `connection`. */
function Line({ connection }: { connection: Connection }) {
  const { setUp, provider, model, missing, allOff } = connection;
  return (
    <p role="status" style={lineStyle}>
      <Mark good={setUp && allOff !== true} />
      {allOff === true ? (
        <span>All four features are Off, so the AI does nothing.</span>
      ) : missing === null ? (
        <span>
          <span style={strong}>Set up:</span> {providerNames[provider]}, model {model}.
        </span>
      ) : (
        <span>
          <span style={strong}>Not set up yet:</span> {neededWords[missing]} Nothing is sent to the
          AI until it is saved.
        </span>
      )}
    </p>
  );
}

/** Whether `answer` has the shape of {@link TestedConnection}. */
const isTested = (answer: unknown): answer is TestedConnection =>
  isRecord(answer) &&
  typeof answer['connected'] === 'boolean' &&
  typeof answer['line'] === 'string';

/** What the test shows: nothing before the first press, the test out, or its line. */
type Test = { kind: 'idle' } | { kind: 'testing' } | { kind: 'tested'; tested: TestedConnection };

/** Runs the `test-connection` call on each press; a press while one is out does nothing. */
function useTest(call: SettingsSectionProps['call']) {
  const [test, setTest] = useState<Test>({ kind: 'idle' });
  const run = useCallback(async () => {
    setTest({ kind: 'testing' });
    const outcome = await call('test-connection', null);
    const tested =
      outcome.ok && isTested(outcome.answer)
        ? outcome.answer
        : { connected: false, line: 'Couldn’t test the connection.' };
    setTest({ kind: 'tested', tested });
  }, [call]);
  return { test, run };
}

const testRow: CSSProperties = {
  marginTop: '0.625rem',
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '0.75rem',
};

/** The "Test connection" button and the line its last test answered. */
function TestConnection({ call }: Pick<SettingsSectionProps, 'call'>) {
  const { test, run } = useTest(call);
  return (
    <div style={testRow}>
      <Button size="sm" disabled={test.kind === 'testing'} onClick={() => void run()}>
        Test connection
      </Button>
      <p aria-live="polite" style={lineStyle}>
        {test.kind === 'testing' && <span style={quiet}>Testing…</span>}
        {test.kind === 'tested' && (
          <>
            <Mark good={test.tested.connected} />
            <span>{test.tested.line}</span>
          </>
        )}
      </p>
    </div>
  );
}

/** `at` in the viewer's own time zone, as "3 Nov, 10:14". */
function whenOf(at: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((each) => each.type === type)?.value ?? '';
  return `${part('day')} ${part('month')}, ${part('hour')}:${part('minute')}`;
}

/** The last settings problem a run met, as one amber line: when, and what, in AI's own words. */
function LastProblemLine({ problem }: { problem: LastProblem }) {
  return (
    <p style={{ ...lineStyle, marginTop: '0.5rem' }}>
      <Mark good={false} />
      <span>
        <span style={strong}>Last problem:</span> {whenOf(problem.at)}: {problem.line}
      </span>
    </p>
  );
}

export function ConnectionSection({ call }: SettingsSectionProps) {
  const shown = useConnection(call);
  if (shown.kind === 'asking') return <p style={{ ...quiet, ...box }}>Checking…</p>;
  if (shown.kind === 'failed') return <p style={{ ...quiet, ...box }}>Couldn’t load</p>;
  const { lastProblem } = shown.connection;
  return (
    <div style={box}>
      <Line connection={shown.connection} />
      {lastProblem !== null && <LastProblemLine problem={lastProblem} />}
      {shown.connection.setUp && <TestConnection call={call} />}
    </div>
  );
}
