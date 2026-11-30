import { createHash } from 'node:crypto';
import type { MeAnswer } from './page-gate';

/** How long a session's signed-in answer is shared with its next page requests. */
export const sharedMeFor = 2000;

/** At most this many sessions' answers are kept at once; the oldest goes first. */
const keptAnswers = 1000;

/** One session's answer, or the question still on its way, and until when it is shared. */
interface Shared {
  answer: Promise<MeAnswer>;
  until: number;
}

/** Each session's shared answer, by a hash of the session. */
type Answers = Map<string, Shared>;

/**
 * The process's one set of shared answers. The proxy and the `/api` forwarding handler are bundled
 * apart, so it lives on `globalThis`, under a key nothing else uses, for both to find.
 */
function processAnswers(): Answers {
  const key = Symbol.for('paperstack.shared-me');
  const global = globalThis as { [key]?: Answers };
  global[key] ??= new Map();
  return global[key];
}

/** One page request's question to the api about who is signed in. */
export interface MeQuestion {
  /**
   * The session it is asked for (the cookie and the address it was sent to), or `undefined` without a
   * session cookie, when nothing is shared.
   */
  session: string | undefined;
  /** Whether to ask the api even when the session has an answer to share; the new answer is shared instead. */
  fresh?: boolean;
  ask: () => Promise<MeAnswer>;
}

/**
 * Shares the api's "who am I?" answer between one session's page requests. Showing a page sends a
 * prefetch for each link on it, and each passes the page gate, which would ask `GET /api/v1/me`; with
 * this, requests of the same session within `sharedMeFor` ms take one answer (or wait for it while it is
 * on its way), so a page and the prefetches of its links ask once. Every change sent to the api through
 * web (`forgetSharedMe`) ends every shared answer, so nobody sees a page from before their own change or
 * anyone else's made in web. Only a signed-in answer is shared: signed out, being restored and
 * can't-reach are asked again. Without a session cookie nothing is shared.
 */
export function createSharedMe(now: () => number = Date.now, answers: Answers = processAnswers()) {
  const share = (key: string, answer: Promise<MeAnswer>) => {
    const entry: Shared = { answer, until: Number.POSITIVE_INFINITY };
    answers.delete(key);
    answers.set(key, entry);
    for (const oldest of answers.keys()) {
      if (answers.size <= keptAnswers) break;
      answers.delete(oldest);
    }
    const forget = () => {
      if (answers.get(key) === entry) answers.delete(key);
    };
    answer.then((found) => {
      if (typeof found === 'object') entry.until = now() + sharedMeFor;
      else forget();
    }, forget);
  };

  return ({ session, fresh = false, ask }: MeQuestion): Promise<MeAnswer> => {
    if (session === undefined) return ask();
    const key = createHash('sha256').update(session).digest('base64url');
    const found = answers.get(key);
    if (!fresh && found && found.until > now()) return found.answer;
    const answer = ask();
    share(key, answer);
    return answer;
  };
}

/**
 * Ends every shared "who am I?" answer, also one still on its way: called once the api has answered a
 * change web sent it (any request but GET, HEAD and OPTIONS), as a change may end a session or change
 * someone's role, organization or what they see.
 */
export function forgetSharedMe(answers: Answers = processAnswers()): void {
  answers.clear();
}
