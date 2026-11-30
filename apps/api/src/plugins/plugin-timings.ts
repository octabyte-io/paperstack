import { Injectable } from '@nestjs/common';

/**
 * The time limits of running a plugin's hook, event handler call or plugin call (ADR 0070, ADR 0078,
 * ADR 0086), shared by
 * the api and the worker. Tests
 * swap in shorter ones (see `shortPluginTimings` in `src/testing/`); the shipped app has no way
 * to change them.
 */
@Injectable()
export class PluginTimings {
  /**
   * How long a hook or handler call may take: then its `ctx.signal` fires and it counts as failed. A
   * hook's process is stopped then too.
   */
  callLimitMs = 30_000;
  /**
   * How long a call gets, once its signal fired, to stop before its process is stopped all the
   * same.
   */
  stopGraceMs = 5_000;
  /**
   * How long the api waits for the worker's answer before taking the worker as down: the hook's
   * limit and grace, with time over for starting the plugin's process.
   */
  answerLimitMs = 40_000;
  /**
   * How long a plugin call (ADR 0086) may take: then its `ctx.signal` fires and it is answered as
   * timed out at once.
   */
  pluginCallLimitMs = 10_000;
  /**
   * How long a plugin call past its limit gets to stop before its plugin's process is restarted,
   * failing any other work running in it, as for a job item.
   */
  pluginCallGraceMs = 10_000;
  /**
   * How long the api waits for the worker's answer to a plugin call before taking the worker as
   * down: the call's limit, with time over for starting the plugin's process.
   */
  pluginCallAnswerLimitMs = 15_000;
}
