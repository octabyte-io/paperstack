// How a handler fails an event at once (ADR 0078): throwing `GiveUp` instead of any other error.

/**
 * The mark PaperStack reads on a thrown error to tell giving up from a failed try. A global symbol,
 * so a copy of the SDK a bundler slipped into the plugin by mistake still gives up.
 */
const giveUpMark = Symbol.for('paperstack.give-up');

/**
 * Thrown by an event handler to fail the event for this plugin at once, with no more tries: say,
 * when the plugin lacks a scope it needs, so trying again can't help. `reason` goes to the worker's
 * log and the audit entry's event panel. Any other error is a failed try, tried again; PaperStack
 * never turns an API refusal into giving up on its own.
 */
export class GiveUp extends Error {
  readonly [giveUpMark] = true;

  constructor(readonly reason: string) {
    super(reason);
    this.name = 'GiveUp';
  }
}
