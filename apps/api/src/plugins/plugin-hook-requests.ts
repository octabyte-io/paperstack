import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Redis } from 'ioredis';
import { currentRequestContext } from '../logging/request-context.js';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import type { z } from 'zod';
import {
  type CallAnswer,
  type CallRequest,
  callOutcomeSchema,
  type HookAnswer,
  type HookRequest,
  hookOutcomeSchema,
  keysOf,
  PLUGIN_HOOKS_REDIS_URL,
} from './plugin-hook-channel.js';
import { PluginTimings } from './plugin-timings.js';

/** The api's side: asks the worker to run a hook or a plugin call and waits for its answer. */
@Injectable()
export class PluginHookRequests {
  private readonly logger = new Logger('Plugins');
  private readonly keys: ReturnType<typeof keysOf>;

  constructor(
    @Inject(PLUGIN_HOOKS_REDIS_URL) private readonly redisUrl: string,
    @Inject(QUEUE_PREFIX) prefix: string,
    private readonly timings: PluginTimings,
  ) {
    this.keys = keysOf(prefix);
  }

  /**
   * Asks a worker to run `request.hook` and answers how it went, or `worker_down` when no worker
   * answered within the answer limit (or Valkey can't be reached). The request is withdrawn then.
   */
  ask(request: HookRequest): Promise<HookAnswer> {
    return this.send(
      { kind: 'hook', ...request },
      hookOutcomeSchema,
      'hook',
      this.timings.answerLimitMs,
    );
  }

  /**
   * Asks a worker to run plugin call `request.call` and answers how it went, or `worker_down` as
   * {@link ask} does, within the plugin call's own answer limit.
   */
  askCall(request: CallRequest): Promise<CallAnswer> {
    return this.send(
      { kind: 'call', ...request },
      callOutcomeSchema,
      'call',
      this.timings.pluginCallAnswerLimitMs,
    );
  }

  /**
   * Sends `request` to a worker, with the id of the api request asking (ADR 0130), and answers its
   * answer read with `outcome`, or `worker_down` when none came within `waitMs`.
   */
  private async send<Outcome>(
    request: object,
    outcome: z.ZodType<Outcome>,
    what: string,
    waitMs: number,
  ): Promise<Outcome | { ok: false; why: 'worker_down' }> {
    const id = randomUUID();
    const requestId = currentRequestContext()?.requestId;
    const sent = requestId === undefined ? request : { ...request, requestId };
    // A connection of its own: waiting for the answer blocks it. No retry: down is down.
    const valkey = new Redis(this.redisUrl, {
      maxRetriesPerRequest: 0,
      enableOfflineQueue: true,
      lazyConnect: true,
    });
    valkey.on('error', () => undefined);
    try {
      await valkey.connect();
      await valkey
        .multi()
        .set(this.keys.request(id), JSON.stringify(sent), 'PX', waitMs)
        .rpush(this.keys.waiting, id)
        .exec();
      const answered = await valkey.blpop(this.keys.answer(id), waitMs / 1000);
      if (answered) return outcome.parse(JSON.parse(answered[1]));
      await valkey.del(this.keys.request(id));
      return { ok: false, why: 'worker_down' };
    } catch (error) {
      this.logger.error(`Could not ask the worker to run a plugin’s ${what}. ${String(error)}`);
      return { ok: false, why: 'worker_down' };
    } finally {
      valkey.disconnect();
    }
  }
}
