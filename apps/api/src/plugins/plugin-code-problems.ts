import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { PLUGIN_HOOKS_REDIS_URL } from './plugin-hook-channel.js';

// What a plugin's code shows only once it loads, which the api can't see for itself since it never
// loads plugin code (ADR 0070): a handler for an event its manifest doesn't list makes the plugin
// unreadable (ADR 0069). The worker notes those problems, by plugin and version, in one Valkey hash
// under the queue's key prefix; the api reads them when it lists plugins. Like the plugin catalogue,
// nothing here is saved in the database: the worker checks each plugin again as it starts.

/** The problems a plugin's code showed as it loaded, at the version they were found in. */
const codeProblemsSchema = z.object({ version: z.string(), problems: z.array(z.string()) });
type CodeProblems = z.infer<typeof codeProblemsSchema>;

const keyOf = (prefix: string) => `${prefix}:plugin-code-problems`;

/** A Valkey connection that gives up at once while Valkey is down, rather than waiting for it. */
const connect = (redisUrl: string) => {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 0, commandTimeout: 2000 });
  valkey.on('error', () => undefined);
  return valkey;
};

/** The worker notes what each plugin's code showed as it loaded; the api reads it. */
@Injectable()
export class PluginCodeProblems implements OnModuleDestroy {
  private readonly logger = new Logger('Plugins');
  private readonly valkey: Redis;
  private readonly key: string;

  constructor(
    @Inject(PLUGIN_HOOKS_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) prefix: string,
  ) {
    this.valkey = connect(redisUrl);
    this.key = keyOf(prefix);
  }

  /** Notes plugin `name` at `version` as having `problems`, or none (clearing an older note). */
  async note(name: string, version: string, problems: string[]): Promise<void> {
    try {
      if (problems.length === 0) await this.valkey.hdel(this.key, name);
      else await this.valkey.hset(this.key, name, JSON.stringify({ version, problems }));
    } catch (error) {
      this.logger.error(`Could not note what plugin ${name}’s code showed. ${String(error)}`);
    }
  }

  /** The noted problems, by plugin name; none while Valkey can't be reached. */
  async read(): Promise<Map<string, CodeProblems>> {
    let noted: Record<string, string>;
    try {
      noted = await this.valkey.hgetall(this.key);
    } catch (error) {
      this.logger.error(`Could not read what the plugins’ code showed. ${String(error)}`);
      return new Map();
    }
    const problems = new Map<string, CodeProblems>();
    for (const [name, json] of Object.entries(noted)) {
      try {
        problems.set(name, codeProblemsSchema.parse(JSON.parse(json)));
      } catch (error) {
        this.logger.error(`Could not read what plugin ${name}’s code showed. ${String(error)}`);
      }
    }
    return problems;
  }

  onModuleDestroy(): void {
    this.valkey.disconnect();
  }
}
