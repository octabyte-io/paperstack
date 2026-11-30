// The plugin's settings in the test environment, kept as PaperStack keeps them (ADR 0069, ADR
// 0074, ADR 0077): a save is judged by the same rules as the api's, only saved values are kept
// (never defaults), each run gets them afresh with the defaults filling the gaps, a required
// setting left empty holds the plugin off, and every secret a run was handed shows as `[secret]`
// in what the plugin writes.
import type { PluginSetting } from '../manifest/plugin-settings.js';
import { checkSettingsSave, isRequired, runValueOf } from '../manifest/setting-values.js';
import type { PluginSettings, PluginSettingValue } from '../plugin.js';

/** Settings as a test gives them: each by its key, `null` to clear one back to its default. */
export type TestSettings = { readonly [key: string]: PluginSettingValue | null };

/** What a secret shows as wherever PaperStack writes about a plugin's run. */
const hidden = '[secret]';

/** `value` as a regular expression that matches just it. */
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** `labels` as words: "API key", "Signature and API key", "A, B and C". */
function listed(labels: readonly string[]): string {
  const last = labels.at(-1) ?? '';
  return labels.length < 2 ? last : `${labels.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * A run's `ctx.settings`: a frozen plain object of the values, printed (`console.log`,
 * `util.inspect`) or turned into JSON with each secret as `[secret]`.
 */
function runSettingsOf(values: Record<string, PluginSettingValue>, secrets: readonly string[]) {
  const shown = () =>
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, secrets.includes(key) ? hidden : value]),
    );
  const settings = { ...values };
  Object.defineProperty(settings, 'toJSON', { value: shown });
  Object.defineProperty(settings, Symbol.for('nodejs.util.inspect.custom'), { value: shown });
  return Object.freeze(settings);
}

/** One installed plugin's saved settings in one test environment. */
export class SavedSettings {
  readonly #saved = new Map<string, PluginSettingValue>();
  /** Every secret value a run was handed, and as it reads inside JSON text. */
  readonly #handed = new Set<string>();
  #found: RegExp | undefined;

  constructor(private readonly list: readonly PluginSetting[]) {}

  /** Saves `values` as PaperStack saves them, or throws naming every problem and saving nothing. */
  save(values: TestSettings): void {
    const check = checkSettingsSave(this.list, values);
    if (!check.ok) {
      const problems = check.problems.map(({ message }) => message).join('; ');
      throw new Error(`The plugin’s settings can’t be saved: ${problems}`);
    }
    for (const [key, value] of Object.entries(check.values)) {
      if (value === null) this.#saved.delete(key);
      else this.#saved.set(key, value);
    }
  }

  /**
   * The required settings that a run would get no value for (nothing fitting saved and no
   * default, or a choices list left with nothing ticked), in the manifest's order.
   */
  get missing(): PluginSetting[] {
    return this.list.filter(
      (setting) =>
        isRequired(setting) && runValueOf(setting, this.#saved.get(setting.key)) === undefined,
    );
  }

  /** "Fill in API key first." while a required setting with no default is empty; else undefined. */
  get needs(): string | undefined {
    const { missing } = this;
    return missing.length === 0
      ? undefined
      : `Fill in ${listed(missing.map(({ label }) => label))} first.`;
  }

  /**
   * `ctx.settings` for a run starting now: each saved value, else its default. `defaultsOnly` is
   * a run before the plugin is installed (`onInstall`), which has only the defaults.
   */
  forRun(defaultsOnly = false): PluginSettings {
    const values: Record<string, PluginSettingValue> = {};
    const secrets: string[] = [];
    for (const setting of this.list) {
      const value = runValueOf(setting, defaultsOnly ? undefined : this.#saved.get(setting.key));
      if (value === undefined) continue;
      values[setting.key] = value;
      if (setting.type === 'secret' && typeof value === 'string') {
        secrets.push(setting.key);
        this.#hand(value);
      }
    }
    return runSettingsOf(values, secrets);
  }

  #hand(secret: string): void {
    const before = this.#handed.size;
    this.#handed.add(secret).add(JSON.stringify(secret).slice(1, -1));
    if (this.#handed.size === before) return;
    // Longest first, so one secret holding another is hidden whole.
    const sorted = [...this.#handed].sort((one, other) => other.length - one.length);
    this.#found = new RegExp(sorted.map(escaped).join('|'), 'g');
  }

  /** `text` with each secret a run was handed so far shown as `[secret]`. */
  hide(text: string): string {
    return this.#found ? text.replace(this.#found, hidden) : text;
  }
}
