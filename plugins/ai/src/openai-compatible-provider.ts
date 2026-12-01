// The one AI provider AI ships: a client of OpenAI's Chat Completions, which OpenAI and most servers
// people run themselves (Ollama, vLLM, LM Studio, LiteLLM, Azure's v1 address) speak. Plain `fetch`,
// no vendor SDK. It always asks for a strict JSON-Schema answer, with no loose-JSON fallback: a
// server that can't give one is to fix in the settings. The key, when set, goes only in the
// `Authorization: Bearer` header, only to the address. It never sleeps, whatever wait a Retry-After
// asks for: the try ends at once and the job's next try asks again. The provider's own error text
// tells its errors apart, and goes with the error only as its `providerText`, the key put out of
// sight, for the job run's failed item.
import type { AiProvider, AskRequest } from './ai-provider.js';
import { fitsSchema } from './fits-schema.js';
import { ProviderError, type ProviderProblem } from './provider-error.js';

/**
 * The most tokens an answer may use, its reasoning included. Without a cap a server may hold back
 * credit for the model's whole output limit before answering (OpenRouter does), so a key with a
 * small spending limit is refused as out of credit, though a real answer is a few hundred tokens.
 * A reasoning model thinks about 2,500 tokens over a short invoice: this leaves room to spare.
 */
const answerTokenCap = 8000;

/** Where to send, which model to ask, with which key. */
interface Connection {
  /** The address up to `/v1`. */
  readonly address: string;
  readonly model: string;
  readonly apiKey: string | undefined;
  /** Whether the server needs a key, as OpenAI does: no key then fails before sending. */
  readonly needsKey: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What an error answer says, read only to tell errors apart. */
interface ErrorFacts {
  readonly code: string;
  readonly type: string;
  readonly param: string;
  /** The error's message, lower case. */
  readonly words: string;
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The facts of an OpenAI error body, `{ error: { message, type, param, code } }`, or Ollama's `{ error: "…" }`. */
function errorFactsOf(body: unknown): ErrorFacts {
  const error = isRecord(body) ? body['error'] : undefined;
  if (!isRecord(error))
    return { code: '', type: '', param: '', words: textOf(error).toLowerCase() };
  return {
    code: textOf(error['code']),
    type: textOf(error['type']),
    param: textOf(error['param']),
    words: textOf(error['message']).toLowerCase(),
  };
}

/** Whether a 400 says the server can't give schema-checked answers. */
const refusesSchema = ({ param, words }: ErrorFacts) =>
  param === 'response_format' || /response_format|json_schema|structured output/u.test(words);

/** Whether an error's words name a spending limit, a budget or the account's credit. */
const namesSpendLimit = ({ words }: ErrorFacts) =>
  /spend(?:ing)?[ _-]?limit|budget|usage limit|billing|credit/u.test(words);

/**
 * Whether an error answer says the account is out of credit: OpenAI's `insufficient_quota`, a 402
 * (Anthropic's `billing_error`, OpenRouter's "insufficient credits"), a 429 naming a spending limit
 * with no Retry-After (a rate limit asks for a wait), or a 400 naming a self-set limit.
 */
function outOfCredit(status: number, facts: ErrorFacts, retryAfter: boolean): boolean {
  if (status === 402) return true;
  if (facts.code === 'insufficient_quota' || facts.type === 'insufficient_quota') return true;
  if (status === 429) return !retryAfter && namesSpendLimit(facts);
  return status === 400 && namesSpendLimit(facts);
}

/** The problem an error status (with its body's facts, and whether a Retry-After came) is. */
function problemOf(status: number, facts: ErrorFacts, retryAfter: boolean): ProviderProblem {
  if (status === 401 || status === 403) return 'keyRefused';
  if (outOfCredit(status, facts, retryAfter)) return 'outOfCredit';
  if (status === 429) return 'busy';
  if (status >= 500) return 'serverError';
  if (facts.code === 'model_not_found') return 'unknownModel';
  if (status === 404) return /model/u.test(facts.words) ? 'unknownModel' : 'wrongAddress';
  if (status === 400 && refusesSchema(facts)) return 'noCheckedAnswers';
  return 'documentRefused';
}

/**
 * The provider's own words for an error answer of `status` with `body`, for the job run's failed
 * item only (Owners and Admins see it on the plugin's jobs page): its status and message, with the
 * key and any key it echoes in part (OpenAI's `sk-test-****9e2b`) put out of sight.
 */
function providerTextOf(status: number, body: unknown, apiKey: string | undefined): string {
  const error = isRecord(body) ? body['error'] : undefined;
  const message = (isRecord(error) ? textOf(error['message']) : textOf(error)).trim();
  const said = `The provider answered ${String(status)}${message === '' ? '.' : `: ${message}`}`;
  const keyless = apiKey === undefined ? said : said.replaceAll(apiKey, '[secret]');
  return keyless.replaceAll(/\S*\*{4}\S*/gu, '[secret]');
}

/** Reads the body of `response` as JSON; a body that isn't JSON reads as `undefined`. */
async function jsonOf(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * `answer` without the parts `schema` doesn't ask for at its top: a server may send back a part
 * that wasn't asked for (a feature turned Off), which is ignored rather than failing the answer.
 */
function askedPartsOf(answer: unknown, schema: AskRequest['schema']): unknown {
  const properties = schema['properties'];
  if (!isRecord(answer) || !isRecord(properties)) return answer;
  return Object.fromEntries(
    Object.entries(answer).filter(([name]) => Object.hasOwn(properties, name)),
  );
}

/** The answer in a Chat Completions body, its asked parts checked against `schema`. */
function answerOf(body: unknown, schema: AskRequest['schema']): unknown {
  const choices = isRecord(body) ? body['choices'] : undefined;
  const choice: unknown = Array.isArray(choices) ? choices[0] : undefined;
  const message = isRecord(choice) ? choice['message'] : undefined;
  if (!isRecord(choice) || !isRecord(message)) throw new ProviderError('answerNotMatching');
  if (choice['finish_reason'] === 'length') throw new ProviderError('answerCutShort');
  const refusal = message['refusal'];
  if (
    choice['finish_reason'] === 'content_filter' ||
    (typeof refusal === 'string' && refusal !== '')
  ) {
    throw new ProviderError('aiRefused');
  }
  let answer: unknown;
  try {
    answer = JSON.parse(textOf(message['content'])) as unknown;
  } catch {
    throw new ProviderError('answerNotMatching');
  }
  const asked = askedPartsOf(answer, schema);
  if (!fitsSchema(asked, schema)) throw new ProviderError('answerNotMatching');
  return asked;
}

/** The provider that asks `connection`'s server. */
export function createOpenAiCompatibleProvider(connection: Connection): AiProvider {
  const { model, apiKey, needsKey } = connection;
  const address = connection.address.replace(/\/+$/u, '');

  /** Sends `request` and resolves to the server's answer and its body. */
  async function send({ instructions, text, schema, signal }: AskRequest) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (apiKey !== undefined) headers['authorization'] = `Bearer ${apiKey}`;
    const body = JSON.stringify({
      model,
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
      max_completion_tokens: answerTokenCap,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'answer', strict: true, schema },
      },
    });
    try {
      const response = await fetch(`${address}/chat/completions`, {
        method: 'POST',
        headers,
        body,
        signal,
        redirect: 'error',
      });
      return { response, body: await jsonOf(response) };
    } catch {
      // Whatever went wrong, the server's words are dropped: only whether time ran out counts.
      throw new ProviderError(signal.aborted ? 'timedOut' : 'unreachable');
    }
  }

  return {
    address,
    model,
    async ask(request) {
      if (needsKey && apiKey === undefined) throw new ProviderError('noKey');
      const { response, body } = await send(request);
      if (!response.ok) {
        const facts = errorFactsOf(body);
        const retryAfter = response.headers.has('retry-after');
        throw new ProviderError(problemOf(response.status, facts, retryAfter), {
          providerText: providerTextOf(response.status, body, apiKey),
        });
      }
      return answerOf(body, request.schema);
    },
  };
}
