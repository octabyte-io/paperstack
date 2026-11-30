import { errorText } from '../logging/logged-error.js';
import type { Logger } from '@nestjs/common';
import type { Database } from './database.js';

/** What the log says when a kept listen is lost, or can't be started. */
export interface ListenWords {
  /** Such as "Lost the connection that tells of exports over". */
  readonly lost: string;
  /** Such as "Could not listen for exports over". */
  readonly failed: string;
}

/**
 * A Postgres `LISTEN` on one channel, calling `heard` at each `NOTIFY`, that its owner keeps up:
 * `keep()` listens unless it already does (or is starting to), so calling it again once the
 * connection was lost listens anew. A lost or failed listen is only logged as a warning; the
 * owner looks anyway now and then, so nothing waits on a wake-up. Once closed, it never listens
 * again, even when a `keep()` was under way.
 */
export class KeptListen {
  private stopListening: (() => Promise<void>) | undefined;
  private starting = false;
  private closed = false;

  constructor(
    private readonly database: Database,
    private readonly channel: string,
    private readonly heard: () => void,
    private readonly logger: Logger,
    private readonly words: ListenWords,
  ) {}

  /** Listens, unless it already does, is starting to, or is closed. */
  async keep(): Promise<void> {
    if (this.isClosed() || this.starting || this.stopListening) return;
    this.starting = true;
    try {
      const stopListening = await this.database.listen(this.channel, this.heard, (error) => {
        this.stopListening = undefined;
        this.logger.warn(`${this.words.lost}: ${error.message}`);
      });
      // Closed while it started: nothing else would end it.
      if (this.isClosed()) await stopListening();
      else this.stopListening = stopListening;
    } catch (error) {
      this.logger.warn(`${this.words.failed}: ${errorText(error)}`);
    } finally {
      this.starting = false;
    }
  }

  /** Whether it was closed (a method, so a check after an `await` reads it afresh). */
  private isClosed(): boolean {
    return this.closed;
  }

  /** Stops listening for good. */
  async close(): Promise<void> {
    this.closed = true;
    const stopListening = this.stopListening;
    this.stopListening = undefined;
    await stopListening?.();
  }
}
