// The AI provider: what AI asks for an answer. Private to this plugin, never in the SDK, so later
// work (another provider such as Anthropic, tags, field values) builds on `ask`'s shape without
// changing it: only fields are ever added. AI's shared code writes the instructions, builds the
// text and makes the schema; a provider only sends them and hands back the answer, or throws a
// `ProviderError` saying what went wrong in AI's own words, never the provider's. A provider is
// made fresh from the settings on every use (each job try, each Test connection).
import type { JsonSchema } from './fits-schema.js';
import { createOpenAiCompatibleProvider } from './openai-compatible-provider.js';
import type { ConnectionSettings } from './setup.js';

/** What a provider is asked. */
export interface AskRequest {
  /** What the AI is to do, sent as the system message. */
  readonly instructions: string;
  /** The text to work on, the document's words among it. */
  readonly text: string;
  /** The JSON Schema the answer must fit, asked for as a strict schema-checked answer. */
  readonly schema: JsonSchema;
  /** Fires when the ask must stop: its time limit, or the worker shutting down. */
  readonly signal: AbortSignal;
}

/** Answers asks, each in the shape its schema gives. */
export interface AiProvider {
  /** The address it sends to, up to `/v1`. */
  readonly address: string;
  /** The model it asks. */
  readonly model: string;
  /** The answer to `request`, checked against its schema; throws a {@link ProviderError} if none. */
  ask(request: AskRequest): Promise<unknown>;
}

/** OpenAI's own address: the address setting is ignored with OpenAI. */
const openAiAddress = 'https://api.openai.com/v1';

/**
 * The provider for `settings`: OpenAI at its own address, which needs a key, or the other
 * OpenAI-compatible server at the typed address, with a key only when one is saved. Both speak
 * OpenAI's Chat Completions.
 */
export function providerFor(settings: ConnectionSettings): AiProvider {
  const openAi = settings.provider === 'openai';
  return createOpenAiCompatibleProvider({
    address: openAi ? openAiAddress : (settings.address ?? ''),
    model: settings.model,
    apiKey: settings.apiKey,
    needsKey: openAi,
  });
}
