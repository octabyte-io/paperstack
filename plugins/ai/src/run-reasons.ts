// What AI says about an AI run that failed: one plain message in AI's own words for each reason a
// run fails, never a provider's own text; also for a run whose document was hidden from plugins,
// and one that turning AI off stopped. "Suggest" answers a file with no words to work from with its
// own line. A settings problem (a refused key, an unknown model) ends its message by saying who can
// fix it ("An Owner or Admin can…"), which the Connection box's "Last problem" line leaves out (see
// `problemSentenceOf`). The same message starts the job run's failed item's error.
import type { RunReason, RunState } from './data/ai-runs.js';
import { kindOf, type ProviderProblem } from './provider-error.js';
import { neededWords, where } from './setup.js';

/** The line for a file with no words to work from, as "Suggest" answers it. */
export const noWordsLine = 'This file has no words to work from.';

/** Said after a reason no try helps with now, though one later may. */
const later = 'Try again later.';

/** A message: what happened, and (for most settings problems) who can fix it, and how. */
interface Message {
  readonly said: string;
  readonly fix?: string;
}

/** The message for each reason a run fails; the unknown model's names the model asked. */
const messages = {
  noKey: { said: neededWords.apiKey, fix: `An Owner or Admin can add it ${where}.` },
  keyRefused: {
    said: 'Your API key was refused.',
    fix: `An Owner or Admin can check it ${where}.`,
  },
  outOfCredit: {
    said: 'Your AI account is out of credit or reached its spending limit. Top it up with your provider, then try again.',
  },
  unknownModel: (model: string) => ({
    said: `The model “${model}” wasn’t found.`,
    fix: `An Owner or Admin can change it ${where}.`,
  }),
  wrongAddress: {
    said: 'Nothing answered at the AI server’s address.',
    fix: `An Owner or Admin can change it ${where}.`,
  },
  noCheckedAnswers: {
    said: 'This server or model can’t give checked answers.',
    fix: `An Owner or Admin can pick another model ${where}.`,
  },
  documentRefused: { said: 'This document is too long for the chosen model.' },
  aiRefused: { said: 'The AI declined to work on this document.' },
  answerCutShort: { said: 'The AI’s answer was cut short.' },
  busy: { said: `The AI provider was too busy. ${later}` },
  serverError: { said: `The AI provider wasn’t working. ${later}` },
  unreachable: { said: `Couldn’t reach the AI server. ${later}` },
  timedOut: { said: `The AI took too long to answer. ${later}` },
  answerNotMatching: { said: `The AI kept giving answers that didn’t fit. ${later}` },
  failed: { said: `Something went wrong. ${later}` },
  hidden: { said: 'This document was hidden from plugins, so nothing was sent.' },
  turnedOff: { said: 'Stopped when the AI plugin was turned off.' },
} as const satisfies Record<RunReason, Message | ((model: string) => Message)>;

/** Whether `reason` is on AI's own list; an answer from a newer AI may bring one this doesn't know. */
const isKnown = (reason: string): reason is RunReason => Object.hasOwn(messages, reason);

/** Whether `reason` is how an ask of the provider failed, rather than one of AI's own. */
const isProviderProblem = (reason: RunReason): reason is ProviderProblem =>
  reason !== 'failed' && reason !== 'hidden' && reason !== 'turnedOff';

/** The message for `reason`, asking `model`. */
function messageFor(reason: RunReason, model: string): Message {
  const message: Message | ((model: string) => Message) = messages[reason];
  return typeof message === 'function' ? message(model) : message;
}

/** The whole message for `reason`, asking `model`: as the section shows it and the failed item's error starts. */
export function messageOf(reason: RunReason, model: string): string {
  const { said, fix } = messageFor(reason, model);
  return fix === undefined ? said : `${said} ${fix}`;
}

/** The sentence for a settings problem in the "Last problem" line: its message without the fix. */
export const problemSentenceOf = (problem: ProviderProblem, model: string): string =>
  messageFor(problem, model).said;

/** How a run that ended with nothing to show is shown: its message, and whether it is a settings problem. */
export interface EndedRun {
  readonly line: string;
  readonly checkSettings: boolean;
}

/**
 * How a run in `state` for `reason` (as the `suggestions` call answers them), asking `model`, is
 * shown when it failed (a reason this AI doesn't know shown as "Something went wrong"); otherwise
 * nothing.
 */
export function endedRunOf(
  state: RunState,
  reason: string | null,
  model: string | null,
): EndedRun | undefined {
  if (state !== 'failed') return undefined;
  const shown = reason !== null && isKnown(reason) ? reason : 'failed';
  return {
    line: messageOf(shown, model ?? ''),
    checkSettings: isProviderProblem(shown) && kindOf(shown) === 'fixSettings',
  };
}
