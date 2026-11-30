// Keeping the "OCR" section's status up to date: the `status` call when the section opens, then
// every 3 seconds while the read is Waiting or Reading… (paused while the browser tab is hidden,
// and checked at once on coming back), stopping at Done, Failed, Skipped and Not read yet (but for a
// version just added, whose automatic read OCR may not have written yet). A new
// document snapshot starts over: with grey lines for another document, keeping the last status
// shown for the same one (as after `refresh()`). A failed first check shows at once; later ones
// keep the last status and retry quietly, the trouble shown only after 3 in a row. A status the
// section learnt itself (a "Run OCR" press) is shown at once, and checked on from there.
import type {
  CallOutcome,
  JsonValue,
  SectionDocument,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect, useRef, useState } from 'react';

import { isOcrStatusValue, type OcrStatusValue } from './status-codes.js';
import type { Note } from './status-sentences.js';

/** What the `status` call answers (see `status-call.ts`). */
export interface OcrStatus {
  readonly versionNumber: number;
  readonly status: OcrStatusValue;
  readonly reason: string | null;
  /** For a read failed as `language_missing`: the ticked languages with no file, as codes. */
  readonly missingLanguages: readonly string[];
  readonly note: Note | null;
  readonly languages: readonly string[];
  readonly pages: number | null;
  readonly at: string | null;
  readonly finishedAt: string | null;
  /**
   * Whether the version came so lately that OCR may not have written its read yet: the section
   * keeps checking while it is Not read yet.
   */
  readonly justAdded: boolean;
  readonly hasText: boolean;
  /** Whether "Run OCR" may be pressed on the file: not one skipped for good. */
  readonly canRun: boolean;
}

/** What the section shows: grey lines at first, the status, or why the first check failed. */
export type Shown =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'shown'; readonly status: OcrStatus; readonly troubled: boolean };

/** Whether `value` is a plain object, as a call's JSON answer may hold. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOrNull = (value: unknown) => value === null || typeof value === 'string';

const isNote = (value: unknown): value is Note =>
  isRecord(value) &&
  typeof value['code'] === 'string' &&
  isRecord(value['numbers']) &&
  Object.values(value['numbers']).every((number) => typeof number === 'number');

const isCodeList = (value: unknown) =>
  Array.isArray(value) && value.every((code) => typeof code === 'string');

/** Whether `answer` has the shape of an {@link OcrStatus}. */
export const isOcrStatus = (answer: unknown): answer is OcrStatus =>
  isRecord(answer) &&
  typeof answer['versionNumber'] === 'number' &&
  isOcrStatusValue(answer['status']) &&
  textOrNull(answer['reason']) &&
  isCodeList(answer['missingLanguages']) &&
  (answer['note'] === null || isNote(answer['note'])) &&
  isCodeList(answer['languages']) &&
  (answer['pages'] === null || typeof answer['pages'] === 'number') &&
  textOrNull(answer['at']) &&
  textOrNull(answer['finishedAt']) &&
  typeof answer['justAdded'] === 'boolean' &&
  typeof answer['hasText'] === 'boolean' &&
  typeof answer['canRun'] === 'boolean';

/** How long between checks while the read is Waiting or Reading…. */
const checkEveryMs = 3_000;

/** How many failed checks in a row, after the first answer, show the trouble. */
const troubleAfter = 3;

/** Whether a read of the version is Waiting or Reading…. */
export const isBusy = (status: OcrStatus) =>
  status.status === 'waiting' || status.status === 'reading';

/** Whether the section checks again: the read is busy, or may start on a version just added. */
const keepsChecking = (status: OcrStatus | undefined) =>
  status !== undefined && (isBusy(status) || (status.status === 'not_read' && status.justAdded));

const tabHidden = () => globalThis.document.visibilityState === 'hidden';

/**
 * The OCR status the section shows for `document`, asked through `call` and kept up to date as
 * above; a new `document` snapshot starts over. `retry` checks at once, for "Try again"; `show`
 * shows `status` at once and checks on from it.
 */
export function useOcrStatus(
  call: (name: string, input: JsonValue) => Promise<CallOutcome>,
  document: SectionDocument,
): { shown: Shown; retry: () => void; show: (status: OcrStatus) => void } {
  const [shown, setShown] = useState<Shown>({ kind: 'loading' });
  const retry = useRef<() => void>(() => undefined);
  const show = useRef<(status: OcrStatus) => void>(() => undefined);
  /** The last status shown, and the document it is of: kept for a new snapshot of it. */
  const kept = useRef<{ documentId: string; status: OcrStatus } | undefined>(undefined);

  useEffect(() => {
    let gone = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = kept.current?.documentId === document.id ? kept.current.status : undefined;
    let failures = 0;
    if (last === undefined) setShown({ kind: 'loading' });

    const showing = (status: OcrStatus) => {
      last = status;
      kept.current = { documentId: document.id, status };
      failures = 0;
      setShown({ kind: 'shown', status, troubled: false });
    };

    // Waits 3 seconds for the next check while the read is busy (or may start) and the tab is shown.
    const later = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!gone && keepsChecking(last) && !tabHidden())
        timer = setTimeout(() => void check(), checkEveryMs);
    };

    const check = async () => {
      if (checking) return;
      checking = true;
      clearTimeout(timer);
      const outcome = await call('status', null);
      checking = false;
      if (gone) return;
      if (outcome.ok && isOcrStatus(outcome.answer)) {
        showing(outcome.answer);
      } else {
        failures += 1;
        const known = last;
        setShown(
          known === undefined
            ? { kind: 'failed' }
            : { kind: 'shown', status: known, troubled: failures >= troubleAfter },
        );
      }
      later();
    };

    const onVisibility = () => {
      if (!tabHidden() && keepsChecking(last)) void check();
      else later();
    };

    retry.current = () => void check();
    show.current = (status) => {
      if (gone) return;
      showing(status);
      later();
    };
    globalThis.document.addEventListener('visibilitychange', onVisibility);
    void check();
    return () => {
      gone = true;
      clearTimeout(timer);
      globalThis.document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [call, document]);

  return {
    shown,
    retry: () => {
      retry.current();
    },
    show: (status) => {
      show.current(status);
    },
  };
}
