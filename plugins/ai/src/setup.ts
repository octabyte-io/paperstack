// Whether AI is set up, read from the settings a run holds: the one place AI reads `ctx.settings`.
// With OpenAI a key must be saved (the model always has a value); with Other server an address
// must be (a key is optional there). AI is never held off while it isn't set up: it stays on, sends
// nothing, and says what is missing. Each feature (Title, Description, Tags, Fields) is Off,
// Suggest or Fill in automatically, Suggest when nothing fitting is saved; with all four Off AI does
// nothing at all.
import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';

/** The Provider setting's options. */
export type ProviderId = 'openai' | 'other';

/** Each provider's name, as the Provider setting's options say it. */
export const providerNames = {
  openai: 'OpenAI',
  other: 'Other OpenAI-compatible server',
} as const satisfies Record<ProviderId, string>;

/** The setting a provider still needs before AI is set up. */
export type MissingSetting = 'apiKey' | 'address';

/** What a missing setting's line says is needed. */
export const neededWords = {
  apiKey: 'OpenAI needs an API key.',
  address: 'Other server needs a server address.',
} as const satisfies Record<MissingSetting, string>;

/** The features AI may be asked for, each with its own setting. */
const features = ['title', 'description', 'tags', 'fields'] as const;

/** A feature AI may be asked for. */
export type Feature = (typeof features)[number];

/** What a feature's setting says AI does for it. */
type FeatureUse = 'off' | 'suggest' | 'fill';

/** Where an Owner or Admin changes AI's settings, as a message names it. */
export const where = 'in Settings → Plugins → AI';

/** A line about AI's settings: what is so, and how an Owner or Admin changes it. */
interface SettingsWords {
  readonly said: string;
  readonly fix: string;
}

/** What the section says while all four features are Off, where nothing can be asked. */
export const allOffWords: SettingsWords = {
  said: 'All AI features are off.',
  fix: `An Owner or Admin can turn them on ${where}.`,
};

/** What the section says while AI isn't set up yet. */
export const notSetUpWords: SettingsWords = {
  said: 'AI isn’t set up yet.',
  fix: `An Owner or Admin can set it up ${where}.`,
};

/** `words` as one line: what is so, then the fix. */
const lineOf = ({ said, fix }: SettingsWords) => `${said} ${fix}`;

/** The line saying all four features are Off, where nothing can be asked. */
export const allOffLine = lineOf(allOffWords);

/** The line saying AI isn't set up yet. */
export const notSetUpLine = lineOf(notSetUpWords);

/** The settings that say which provider AI asks, and how. */
export interface ConnectionSettings {
  readonly provider: ProviderId;
  /** The server address, for Other server only; ignored with OpenAI. */
  readonly address: string | undefined;
  readonly model: string;
  readonly apiKey: string | undefined;
}

/** AI's settings as one run reads them. */
export interface AiSettings extends ConnectionSettings {
  readonly autoSuggest: boolean;
  /** What AI does for each feature. */
  readonly features: Readonly<Record<Feature, FeatureUse>>;
  /** Whether the AI may propose tags the organization doesn't have yet. */
  readonly newTags: boolean;
}

/** The model used when none is saved, as the manifest's default. */
const defaultModel = 'gpt-6-luna';

const featureUseOf = (value: unknown): FeatureUse =>
  value === 'off' || value === 'fill' ? value : 'suggest';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** AI's settings in `ctx`, a provider it no longer has read as OpenAI. */
export function settingsOf(ctx: Pick<HandlerContext, 'settings'>): AiSettings {
  const { provider, address, model, apiKey, autoSuggest, newTags } = ctx.settings;
  const { title, description, tags, fields } = ctx.settings;
  return {
    provider: provider === 'other' ? 'other' : 'openai',
    address: text(address),
    model: text(model) ?? defaultModel,
    apiKey: text(apiKey),
    autoSuggest: autoSuggest !== false,
    features: {
      title: featureUseOf(title),
      description: featureUseOf(description),
      tags: featureUseOf(tags),
      fields: featureUseOf(fields),
    },
    newTags: newTags !== false,
  };
}

/** Whether AI is asked for `feature` under `settings`: unless it is Off. */
export const asks = (settings: AiSettings, feature: Feature) =>
  settings.features[feature] !== 'off';

/** Whether all four features are Off under `settings`, so AI does nothing. */
export const allOff = (settings: AiSettings) => !features.some((each) => asks(settings, each));

/** What `settings` still lacks before AI is set up, or `null` when it is set up. */
export function missingOf(settings: ConnectionSettings): MissingSetting | null {
  if (settings.provider === 'openai') return settings.apiKey === undefined ? 'apiKey' : null;
  return settings.address === undefined ? 'address' : null;
}
