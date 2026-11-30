// How a job's item step fails its item at once (the ADR on plugin jobs as lists of items):
// throwing `ItemFailed` instead of any other error.

/**
 * The mark PaperStack reads on a thrown error to tell a failed item from a failed try. A global
 * symbol, so a copy of the SDK a bundler slipped into the plugin by mistake still fails the item.
 */
const itemFailedMark = Symbol.for('paperstack.item-failed');

/**
 * Thrown by a job's item step to fail this item now, with no more tries: say, when the document is
 * gone, so trying again can't help. The message is listed beside the item among the run's failed
 * items; the run's other items carry on. Any other error is a failed try, tried again.
 */
export class ItemFailed extends Error {
  readonly [itemFailedMark] = true;

  constructor(message: string) {
    super(message);
    this.name = 'ItemFailed';
  }
}
