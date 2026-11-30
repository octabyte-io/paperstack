/**
 * An image no program can read, such as a broken file: trying again can't help, so its job item
 * fails at once with this message.
 */
export class UnreadableImage extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnreadableImage';
  }
}

/** A read that went past its time limit: tried again, and failed as "took too long" at the last. */
export class TookTooLong extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TookTooLong';
  }
}
