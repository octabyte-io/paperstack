// AI's `test-connection` call, the Connection box's "Test connection" button: one tiny real request
// with the saved settings, through the same provider code a document's ask goes through, asking
// for the strict answer `{ ok: true }`. A settings call (ADR 0109): the Owner and Admins only,
// 10 seconds, one try; it writes only to clear the last settings problem once the provider
// answers. It answers one plain line in AI's own words, never the provider's, whose error text
// may echo the key.
import type { CallFacts, HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

import { type AiProvider, providerFor } from './ai-provider.js';
import { onSettings } from './connection-call.js';
import { ProviderError, type ProviderProblem } from './provider-error.js';
import { clearSettingsProblem } from './settings-problem.js';
import { missingOf, neededWords, settingsOf } from './setup.js';

/** What the `test-connection` call answers. A type, not an interface, so it counts as plain JSON. */
export type TestedConnection = { connected: boolean; line: string };

/**
 * How long the request may take: under the call's own 10 seconds, so the answer still gets back to
 * the page in time.
 */
const testLimitMs = 9_000;

const schema = {
  type: 'object',
  properties: { ok: { type: 'boolean', enum: [true] } },
  required: ['ok'],
  additionalProperties: false,
};

const busy = 'The server is busy or having trouble. Try again in a moment.';
const offAnswer = 'The server answered, but not as asked. Try again, or try another model.';

/** The line for each problem, for a provider at an address. */
const lineOf = (problem: ProviderProblem, { address }: AiProvider): string =>
  ({
    busy,
    serverError: busy,
    unreachable: `Couldn’t reach ${address}.`,
    wrongAddress: `Couldn’t reach ${address}.`,
    timedOut:
      'No answer within 10 seconds. A local server may still be loading the model; try again.',
    answerNotMatching: offAnswer,
    noKey: neededWords.apiKey,
    keyRefused: 'The key was refused.',
    outOfCredit: 'The account has no credit left.',
    unknownModel: 'This model isn’t on the server.',
    noCheckedAnswers: 'This server or model can’t give checked answers.',
    documentRefused: offAnswer,
    aiRefused: offAnswer,
    answerCutShort: offAnswer,
  })[problem];

/** Tests the connection the saved settings in `ctx` make. */
async function testConnection(ctx: HandlerContext): Promise<TestedConnection> {
  const settings = settingsOf(ctx);
  const missing = missingOf(settings);
  if (missing !== null)
    return { connected: false, line: `Not set up yet: ${neededWords[missing]}` };
  const provider = providerFor(settings);
  try {
    await provider.ask({
      instructions: 'This is a connection test. Answer with ok set to true.',
      text: 'Are you there?',
      schema,
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(testLimitMs)]),
    });
    // The provider answered: whatever settings problem a run met before is fixed.
    await clearSettingsProblem(ctx);
    return { connected: true, line: `Connected: ${provider.model} answered.` };
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return { connected: false, line: lineOf(error.problem, provider) };
  }
}

/** AI's `test-connection` call, from its settings page. */
export const testConnectionCall = async (call: CallFacts, ctx: HandlerContext) => {
  onSettings(call);
  return testConnection(ctx);
};
