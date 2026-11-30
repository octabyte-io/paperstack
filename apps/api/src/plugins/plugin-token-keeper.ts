import { Injectable } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { pluginTokenLifetimeMs, PluginTokens } from './plugin-tokens.js';

/**
 * How long before a plugin token runs out the worker makes a fresh one: far longer than any one
 * handler call may run, so a token handed to a call never runs out during it.
 */
const renewBeforeMs = 15 * 60 * 1000;

/** A token the keeper made, and when. */
interface Held {
  token: string;
  madeAt: number;
}

/**
 * The worker's plugin tokens (ADR 0072): one per plugin per organization, made the first time
 * the plugin's process needs it there and renewed before its hour runs out. One that stopped
 * working (the plugin was turned off, then maybe on again) is replaced by a fresh one. The tokens
 * live only in the worker's memory and the plugin's process, never in a log line.
 */
@Injectable()
export class PluginTokenKeeper {
  /** The token being made or held for each plugin in each organization. */
  private readonly held = new Map<string, Promise<Held>>();

  constructor(
    private readonly tokens: PluginTokens,
    private readonly clock: Clock,
  ) {}

  /**
   * A working token of plugin `name` in organization `organizationId`, made now when none is held,
   * the one held is near its end, or it no longer works. Throws when the plugin isn't installed or
   * is off there.
   */
  async tokenFor(name: string, organizationId: string): Promise<string> {
    const key = JSON.stringify([name, organizationId]);
    const holding = this.held.get(key);
    if (holding) {
      const held = await holding.catch(() => undefined);
      if (held && (await this.stillGood(held))) return held.token;
      // Another call may have renewed it meanwhile.
      if (this.held.get(key) !== holding) return this.tokenFor(name, organizationId);
    }
    const making = this.make(name, organizationId);
    this.held.set(key, making);
    try {
      return (await making).token;
    } catch (error) {
      if (this.held.get(key) === making) this.held.delete(key);
      throw error;
    }
  }

  private async make(name: string, organizationId: string): Promise<Held> {
    const madeAt = this.clock.now().getTime();
    return { token: await this.tokens.make(organizationId, name), madeAt };
  }

  /** Whether `held` is far enough from its end, and still works. */
  private async stillGood(held: Held): Promise<boolean> {
    const endsIn = held.madeAt + pluginTokenLifetimeMs - this.clock.now().getTime();
    return endsIn > renewBeforeMs && (await this.tokens.find(held.token)) !== undefined;
  }
}
