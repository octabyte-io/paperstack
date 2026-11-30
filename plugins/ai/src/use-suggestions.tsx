// Keeping the "AI suggestions" section up to date: the `suggestions` call when the section opens,
// then every 3 seconds while a run is waiting or running, or may still start by itself: on a new
// upload, or once OCR reads a version with no words yet, which "Run OCR" may start at any moment
// (paused while the browser tab is hidden, checked at once on coming back). A new
// snapshot of the same document checks again in the background, keeping what is shown; another
// document starts over. A failed check keeps what is shown and tries again on the next tick; a
// failed first check says so. An answer the section got another way (from "Suggest", or a
// decision) is shown at once, and the checks go on from it; an answer to an older ask is dropped.
import type {
  CallOutcome,
  JsonValue,
  SectionDocument,
} from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect, useRef, useState } from 'react';

import type { RunState } from './data/ai-runs.js';
import { lookingFrom } from './moment-value.js';

/** One AI suggestion as the `suggestions` call answers it (see `suggestions-call.ts`). */
export interface ShownSuggestion {
  readonly id: string;
  readonly kind: 'title' | 'description';
  readonly value: string;
  readonly state: 'suggested' | 'accepted' | 'rejected';
  /** The version whose run made it. */
  readonly versionNumber: number;
  readonly edited: boolean;
  readonly decidedAt: string | null;
  /** Who decided it: the person looking, or someone by name; null while waiting or counted as used. */
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
}

/** What every Automatic fill the `suggestions` call answers tells: a value AI wrote itself. */
interface ShownFillBase {
  readonly id: string;
  /** Filled, and still so; or undone since by a person. */
  readonly state: 'filled' | 'undone';
  /** When it was undone; null while filled. */
  readonly decidedAt: string | null;
  /** Who undid it: the person looking, or someone by name; null while filled. */
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
  /** The version whose run filled it. */
  readonly versionNumber: number;
  readonly filledAt: string | null;
  /** Whether the document's value was changed since, so it can't be undone here. */
  readonly changedSince: boolean;
}

/**
 * One Automatic fill as the `suggestions` call answers it: a title or description with the value
 * written (and for a title, the one it replaced); a tag added, in its current name (`value`) and
 * colour (null once deleted); or a field's value written, in the api's form, with the field's
 * current name, its type and, for a field with options, its options.
 */
export type ShownFill = ShownFillBase &
  (
    | {
        readonly kind: 'title' | 'description';
        readonly value: string;
        /** For a title, the one it replaced; null for a description. */
        readonly was: string | null;
      }
    | {
        readonly kind: 'tag';
        readonly value: string;
        readonly was: null;
        readonly tagId: string | null;
        readonly color: string | null;
      }
    | {
        readonly kind: 'field';
        readonly value: string;
        readonly was: null;
        readonly fieldId: string;
        readonly name: string;
        readonly type: string;
        readonly options?: readonly ShownOption[];
      }
  );

/** One AI tag suggestion as the `suggestions` call answers it: an existing tag, or a new one. */
export interface ShownTag {
  readonly id: string;
  readonly state: 'suggested' | 'accepted' | 'rejected';
  readonly versionNumber: number;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
  /** The organization's tag, by id; for a new tag, null until accepted, then the tag added. */
  readonly tagId: string | null;
  /** The tag's current name, or a new tag's name while it has no tag. */
  readonly name: string;
  /** The tag's colour, by name; null for a new tag while it has no tag. */
  readonly color: string | null;
  readonly new: boolean;
}

/**
 * One AI field value suggestion as the `suggestions` call answers it: for one of the organization's
 * fields, in its current name, beside the document's value in it now.
 */
export interface ShownField {
  readonly id: string;
  readonly state: 'suggested' | 'accepted' | 'rejected';
  readonly versionNumber: number;
  readonly decidedAt: string | null;
  readonly decidedBy: { readonly you: boolean; readonly name: string | null } | null;
  readonly fieldId: string;
  /** The field's current name. */
  readonly name: string;
  /** The field's type, as the api names it. */
  readonly type: string;
  /** The suggested value; once accepted, the value written. For a select field, an option's id. */
  readonly value: string;
  /** The document's value in the field now; null when it is empty. */
  readonly now: string | null;
  readonly edited: boolean;
  /** For a select field, its options as they are now, in option order; none for other fields. */
  readonly options?: readonly ShownOption[];
}

/** What drawing a field's value needs of it: its type and, for a field with options, its options. */
export type FieldLook = Pick<ShownField, 'type' | 'options'>;

/** One option of a select field: its id, its current name and its colour, by name. */
export interface ShownOption {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

/** A document's AI run as the call answers it. */
interface ShownRun {
  readonly state: RunState;
  /** Its reason: on AI's own list, though an answer from a newer AI may bring one this doesn't know. */
  readonly reason: string | null;
  /** The model asked, for a run that failed as it wasn't found. */
  readonly model?: string | null;
  readonly versionNumber: number;
  /** How it started: by itself on the upload, or "Suggest" pressed by `askedBy`. */
  readonly startedHow?: string;
  /** Who pressed "Suggest": the person looking (`you`), or by name; none for an upload's run. */
  readonly askedBy?: { readonly you: boolean; readonly name: string | null } | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

/** What the `suggestions` call answers. */
export interface Suggestions {
  readonly setUp: boolean;
  /** Whether all four features are Off: AI does nothing, and "Suggest with AI" isn't offered. */
  readonly allOff?: boolean;
  /** Who answers, as the footer names it, such as "OpenAI". */
  readonly provider: string;
  readonly versionNumber: number;
  readonly justAdded: boolean;
  /** Whether the current version has no run and no words yet: the section waits on OCR. */
  readonly noWordsYet: boolean;
  /** Whether the current version's run is done and newer words were read since: "Suggest again". */
  readonly newerWords: boolean;
  /** The document's current title and description, and the tags it carries, by id. */
  readonly now: {
    readonly title: string;
    readonly description: string;
    readonly tagIds: readonly string[];
  };
  readonly run: ShownRun | null;
  readonly suggestions: readonly ShownSuggestion[];
  /** Its tag suggestions, existing tags first, then new ones. */
  readonly tags: readonly ShownTag[];
  /** Its field value suggestions, in the organization's field order; none when left out. */
  readonly fields?: readonly ShownField[];
  /** The values AI filled in itself, a title first, then a description, tags and fields; none when left out. */
  readonly filled?: readonly ShownFill[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRun = (value: unknown): value is ShownRun =>
  isRecord(value) &&
  typeof value['state'] === 'string' &&
  typeof value['versionNumber'] === 'number' &&
  typeof value['startedAt'] === 'string';

const isSuggestion = (value: unknown): value is ShownSuggestion =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  (value['kind'] === 'title' || value['kind'] === 'description') &&
  typeof value['value'] === 'string' &&
  typeof value['state'] === 'string' &&
  typeof value['versionNumber'] === 'number';

const isTag = (value: unknown): value is ShownTag =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  typeof value['state'] === 'string' &&
  typeof value['name'] === 'string' &&
  typeof value['new'] === 'boolean' &&
  (value['color'] === null || typeof value['color'] === 'string');

const isOption = (value: unknown): value is ShownOption =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  typeof value['name'] === 'string' &&
  typeof value['color'] === 'string';

const isField = (value: unknown): value is ShownField =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  typeof value['state'] === 'string' &&
  typeof value['fieldId'] === 'string' &&
  typeof value['name'] === 'string' &&
  typeof value['type'] === 'string' &&
  typeof value['value'] === 'string' &&
  (value['now'] === null || typeof value['now'] === 'string') &&
  (value['options'] === undefined ||
    (Array.isArray(value['options']) && value['options'].every(isOption)));

/** Whether `value` holds what a filled line of its kind tells beside the value. */
const hasKindParts = (value: Record<string, unknown>) => {
  switch (value['kind']) {
    case 'title':
    case 'description':
      return value['was'] === null || typeof value['was'] === 'string';
    case 'tag':
      return value['color'] === null || typeof value['color'] === 'string';
    case 'field':
      return (
        typeof value['fieldId'] === 'string' &&
        typeof value['name'] === 'string' &&
        typeof value['type'] === 'string' &&
        (value['options'] === undefined ||
          (Array.isArray(value['options']) && value['options'].every(isOption)))
      );
    default:
      return false;
  }
};

const isFill = (value: unknown): value is ShownFill =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  (value['state'] === 'filled' || value['state'] === 'undone') &&
  typeof value['value'] === 'string' &&
  hasKindParts(value) &&
  typeof value['versionNumber'] === 'number' &&
  typeof value['changedSince'] === 'boolean';

/** Whether `answer` has the shape of {@link Suggestions}. */
export const isSuggestions = (answer: unknown): answer is Suggestions =>
  isRecord(answer) &&
  typeof answer['setUp'] === 'boolean' &&
  (answer['allOff'] === undefined || typeof answer['allOff'] === 'boolean') &&
  typeof answer['provider'] === 'string' &&
  typeof answer['versionNumber'] === 'number' &&
  typeof answer['justAdded'] === 'boolean' &&
  typeof answer['noWordsYet'] === 'boolean' &&
  typeof answer['newerWords'] === 'boolean' &&
  isRecord(answer['now']) &&
  typeof answer['now']['title'] === 'string' &&
  typeof answer['now']['description'] === 'string' &&
  Array.isArray(answer['now']['tagIds']) &&
  answer['now']['tagIds'].every((id) => typeof id === 'string') &&
  (answer['run'] === null || isRun(answer['run'])) &&
  Array.isArray(answer['suggestions']) &&
  answer['suggestions'].every(isSuggestion) &&
  Array.isArray(answer['tags']) &&
  answer['tags'].every(isTag) &&
  (answer['fields'] === undefined ||
    (Array.isArray(answer['fields']) && answer['fields'].every(isField))) &&
  (answer['filled'] === undefined ||
    (Array.isArray(answer['filled']) && answer['filled'].every(isFill)));

/** Whether a run of the document is waiting or running. */
export const isWorking = (shown: Suggestions) =>
  shown.run?.state === 'waiting' || shown.run?.state === 'running';

/** How long between checks while a run is going or may start. */
const checkEveryMs = 3_000;

/** What the section shows: grey lines at first, the answer, or that the first check failed. */
export type Shown =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'shown'; readonly suggestions: Suggestions };

const tabHidden = () => globalThis.document.visibilityState === 'hidden';

/** The answer shown, kept across snapshots of one document, and the ticket of the ask it answered. */
interface Kept {
  readonly documentId: string;
  readonly answer: Suggestions | undefined;
  readonly ticket: number;
}

/**
 * The AI suggestions the section shows for `document`, asked through `call`, kept up to date, and
 * `show` to show an answer got another way (from "Suggest", or a decision). A new snapshot of the
 * same document (the page read it again after a change) checks again in the background, keeping
 * what is shown meanwhile; another document starts over. Each ask takes a ticket as it starts, so
 * an answer to an ask older than the one shown is dropped.
 */
export function useSuggestions(
  call: (name: string, input: JsonValue) => Promise<CallOutcome>,
  document: SectionDocument,
): { shown: Shown; show: (answer: Suggestions) => void } {
  const [shown, setShown] = useState<Shown>({ kind: 'loading' });
  const kept = useRef<Kept>({ documentId: document.id, answer: undefined, ticket: 0 });
  const tickets = useRef(0);
  const shower = useRef<(answer: Suggestions) => void>(() => undefined);

  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (kept.current.documentId !== document.id) {
      kept.current = { documentId: document.id, answer: undefined, ticket: tickets.current };
      setShown({ kind: 'loading' });
    }

    const keepsChecking = () => {
      const last = kept.current.answer;
      return last !== undefined && (isWorking(last) || last.justAdded || last.noWordsYet);
    };

    const showAnswer = (answer: Suggestions, ticket: number) => {
      if (ticket < kept.current.ticket) return;
      kept.current = { documentId: document.id, answer, ticket };
      setShown({ kind: 'shown', suggestions: answer });
    };

    const check = async () => {
      clearTimeout(timer);
      tickets.current += 1;
      const ticket = tickets.current;
      const outcome = await call('suggestions', lookingFrom());
      if (gone) return;
      if (outcome.ok && isSuggestions(outcome.answer)) {
        showAnswer(outcome.answer, ticket);
      } else if (kept.current.answer === undefined) {
        setShown({ kind: 'failed' });
      }
      checkLater();
    };

    const checkLater = () => {
      if (keepsChecking() && !tabHidden()) timer = setTimeout(() => void check(), checkEveryMs);
    };

    shower.current = (answer) => {
      clearTimeout(timer);
      tickets.current += 1;
      showAnswer(answer, tickets.current);
      checkLater();
    };

    // Coming back to the tab checks at once; leaving it stops the checks until then.
    const listening = new AbortController();
    globalThis.document.addEventListener(
      'visibilitychange',
      () => {
        clearTimeout(timer);
        if (!tabHidden() && keepsChecking()) void check();
      },
      { signal: listening.signal },
    );
    void check();
    return () => {
      gone = true;
      clearTimeout(timer);
      listening.abort();
    };
  }, [call, document]);

  return {
    shown,
    show: (answer) => {
      shower.current(answer);
    },
  };
}
