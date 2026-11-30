import { errorText } from '../logging/logged-error.js';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Database } from '../database/database.js';
import { pluginSecrets } from '../database/schema/index.js';
import { Secrets } from '../secrets/secrets.js';

/**
 * Tells the server's log at api start, once, how many plugin secrets are locked under a key the
 * install has neither as `SECRETS_KEY` nor in `SECRETS_PREVIOUS_KEYS` (ADR 0060), so a wrong or
 * lost key is found at once rather than when a plugin runs. It names no value and no key, and the
 * api keeps running: those secrets read as can't be read.
 */
@Injectable()
export class UnknownSecretsKeyWarning implements OnApplicationBootstrap {
  private readonly logger = new Logger('Secrets');

  constructor(
    private readonly database: Database,
    private readonly secrets: Secrets,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const rows = await this.database.db
        .select({ value: pluginSecrets.value })
        .from(pluginSecrets);
      const unknown = rows.filter(({ value }) => !this.secrets.hasKeyFor(value)).length;
      if (unknown === 0) return;
      const one = unknown === 1;
      this.logger.warn(
        `${String(unknown)} plugin ${one ? 'secret is' : 'secrets are'} locked with a secrets key this PaperStack doesn’t have (neither SECRETS_KEY nor one of SECRETS_PREVIOUS_KEYS), so ${one ? 'it' : 'they'} can’t be read. Start PaperStack with the key ${one ? 'it was' : 'they were'} locked with, or have an Owner or Admin enter ${one ? 'it' : 'them'} again.`,
      );
    } catch (error) {
      this.logger.error(`Checking the keys of the plugin secrets failed: ${errorText(error)}`);
    }
  }
}
