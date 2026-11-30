// AI's `connection` call: the answer the "Connection" box on AI's settings page draws, read afresh
// each time the box opens (ADR 0109: the Owner and Admins, saved settings only, writes nothing). It
// says whether AI is set up and what is missing, when all four features are Off, and the last
// settings problem a run met while the connection settings are still the ones it happened under
// (see `settings-problem.ts`), in AI's own words; it never answers the key, the address or the
// provider's own words.
import { type CallFacts, GiveUp, type HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { problemSentenceOf } from './run-reasons.js';
import { currentSettingsProblemOf } from './settings-problem.js';
import { allOff, type MissingSetting, missingOf, type ProviderId, settingsOf } from './setup.js';

/** The last settings problem as the box shows it: its sentence, and when it happened. */
export type LastProblem = { line: string; at: string };

/** What the `connection` call answers. A type, not an interface, so it counts as plain JSON. */
export type Connection = {
  setUp: boolean;
  provider: ProviderId;
  model: string;
  /** The setting still to fill in before AI is set up; `null` once it is. */
  missing: MissingSetting | null;
  /** Present, true, when all four features are Off, so AI does nothing. */
  allOff?: true;
  /** The last settings problem still current; `null` when there is none. */
  lastProblem: LastProblem | null;
};

/** The `connection` call's answer for the saved settings in `ctx`. */
async function connectionOf(ctx: HandlerContext): Promise<Connection> {
  const settings = settingsOf(ctx);
  const missing = missingOf(settings);
  const problem = await currentSettingsProblemOf(ctx, settings);
  return {
    setUp: missing === null,
    provider: settings.provider,
    model: settings.model,
    missing,
    ...(allOff(settings) ? { allOff: true as const } : {}),
    lastProblem:
      problem === undefined
        ? null
        : {
            line: problemSentenceOf(problem.problem, problem.model),
            at: problem.happenedAt.toISOString(),
          },
  };
}

/** Throws unless `call` runs from AI's settings page. */
export function onSettings(call: CallFacts): void {
  if (call.where !== 'settings') throw new GiveUp('This runs on AI’s settings page.');
}

/** AI's `connection` call, from its settings page. */
export const connectionCall = async (call: CallFacts, ctx: HandlerContext) => {
  onSettings(call);
  return connectionOf(ctx);
};
