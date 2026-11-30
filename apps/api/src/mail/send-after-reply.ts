import type { Logger } from '@nestjs/common';
import { MailNotSetUpError, MailSendError } from './mail-sender.js';

/**
 * Runs `send` once the current answer has gone, without the answer waiting for it. A failed send
 * changes nothing the caller did: a {@link MailSendError} or {@link MailNotSetUpError} was already
 * logged by the mail sender, and anything else is logged on `logger` after `failure` (such as
 * `Reset asked`).
 */
export function sendAfterReply(logger: Logger, failure: string, send: () => Promise<void>): void {
  // A macrotask runs after the answer, which Nest writes as soon as the handler resolves.
  setImmediate(() => {
    send().catch((error: unknown) => {
      if (error instanceof MailSendError || error instanceof MailNotSetUpError) return;
      logger.error(`${failure}: failed: ${String(error)}`);
    });
  });
}
