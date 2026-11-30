import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Redis } from 'ioredis';
import { runUnderRequestId } from '../logging/request-context.js';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import {
  answerKeptMs,
  callRequestSchema,
  keysOf,
  PLUGIN_HOOKS_REDIS_URL,
  requestSchema,
} from './plugin-hook-channel.js';
import { PluginHost } from './plugin-host.js';

/** The worker's side: takes each hook or call request, runs it in the plugin host and answers. */
@Injectable()
export class PluginHookListener implements OnApplicationBootstrap {
  private readonly logger = new Logger('Plugins');
  private readonly keys: ReturnType<typeof keysOf>;
  /** Waits for requests; blocked while it does. */
  private readonly waiting: Redis;
  /** Takes requests and sends answers. */
  private readonly valkey: Redis;
  private readonly answering = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    @Inject(PLUGIN_HOOKS_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) prefix: string,
    private readonly host: PluginHost,
  ) {
    this.keys = keysOf(prefix);
    this.waiting = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.valkey = new Redis(redisUrl, { maxRetriesPerRequest: null });
    for (const connection of [this.waiting, this.valkey]) connection.on('error', () => undefined);
  }

  onApplicationBootstrap(): void {
    void this.listen();
  }

  /**
   * Takes no more requests, stops the plugin host (firing the signal of each hook running and
   * giving it the grace to finish), sends the answers still owed, then disconnects.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    // Ends the wait for the next request; while Valkey is down that wait may never settle.
    this.waiting.disconnect();
    await this.host.stop();
    await Promise.all(this.answering);
    this.valkey.disconnect();
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private async listen(): Promise<void> {
    while (!this.stopped) {
      let taken: [string, string] | null;
      try {
        taken = await this.waiting.blpop(this.keys.waiting, 1);
      } catch (error) {
        // stop() closes the connection the wait is on.
        if (this.isStopped()) return;
        this.logger.error(`Lost Valkey while waiting for plugin hooks. ${String(error)}`);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      if (!taken) continue;
      const answer = this.answer(taken[1]);
      this.answering.add(answer);
      void answer.finally(() => this.answering.delete(answer));
    }
  }

  /**
   * Runs the request `id`, unless the api stopped waiting for it, under the id of the api request
   * that asked (ADR 0130), and sends the answer.
   */
  private async answer(id: string): Promise<void> {
    try {
      const saved = await this.valkey.getdel(this.keys.request(id));
      if (saved === null) return;
      const request = requestSchema.parse(JSON.parse(saved));
      const outcome = await runUnderRequestId(request.requestId, () =>
        request.kind === 'hook'
          ? this.host.runHook(request.plugin, request.version, request.hook, request.organizationId)
          : // Read again with the call's own schema, which leaves out the kind of request.
            this.host.runCall(callRequestSchema.parse(request)),
      );
      await this.valkey
        .multi()
        .rpush(this.keys.answer(id), JSON.stringify(outcome))
        .pexpire(this.keys.answer(id), answerKeptMs)
        .exec();
    } catch (error) {
      this.logger.error(`Could not answer a plugin hook or call request. ${String(error)}`);
    }
  }
}
