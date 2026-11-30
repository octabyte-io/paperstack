/** A plugin's own code failing: its hook, handler or job step threw, crashed or ran past its time. */
class PluginFailed extends Error {
  override readonly name = 'PluginFailed';
}

/** Which of a plugin's work failed. */
type PluginWork = 'hook' | 'handler' | 'job listing' | 'job item';

/**
 * The error a plugin's failed `work` is reported as (ADR 0127): a fixed description, such as "A
 * plugin job item failed", and never the plugin's reason, which is the plugin's own free text and
 * may name anything. It holds no stack frames: the worker's frames say nothing about the plugin's
 * bug. The reason and the plugin's own stack stay in the worker's log under `plugin:<name>`.
 */
export function pluginFailure(work: PluginWork): Error {
  const error = new PluginFailed(`A plugin ${work} failed`);
  error.stack = `PluginFailed: ${error.message}`;
  return error;
}
