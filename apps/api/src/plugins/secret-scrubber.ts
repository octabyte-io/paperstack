import type { SettingsHandOver } from './plugin-run-settings.js';

/** What a secret's value shows as wherever PaperStack writes about a plugin's run. */
const scrubbedSecret = '[secret]';

/** `value` as a regular expression that matches just it. */
const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/**
 * The secret values one plugin's process was handed, for any organization, so that everything
 * PaperStack writes about the plugin's runs (its log lines, what it prints, a failed try's error
 * and stack) shows `[secret]` in their place, even when the plugin's own code quotes them. Each
 * value also as it reads inside JSON text, where quotes and backslashes are escaped.
 */
export class SecretScrubber {
  private readonly values = new Set<string>();
  /**
   * Finds any of the values in one pass, longest first, so one secret holding another is scrubbed
   * whole; nothing until a value is kept.
   */
  private found: RegExp | undefined;

  /** Keeps the secrets of a run's `settings`, before they go to the plugin's process. */
  keep(settings: SettingsHandOver): void {
    const before = this.values.size;
    for (const key of settings.secrets) {
      const value = settings.values[key];
      if (typeof value !== 'string' || value === '') continue;
      this.values.add(value);
      this.values.add(JSON.stringify(value).slice(1, -1));
    }
    if (this.values.size !== before) {
      const sorted = [...this.values].sort((one, other) => other.length - one.length);
      this.found = new RegExp(sorted.map(escaped).join('|'), 'g');
    }
  }

  /** `text` with each secret kept so far replaced by `[secret]`. */
  scrub(text: string): string {
    return this.found ? text.replace(this.found, scrubbedSecret) : text;
  }
}
