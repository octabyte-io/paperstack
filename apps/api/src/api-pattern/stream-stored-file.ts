import { type Logger, StreamableFile } from '@nestjs/common';
import type { Readable } from 'node:stream';

/** A response a handler sets headers on. */
export interface HeaderResponse {
  setHeader(name: string, value: string): unknown;
}

/** The response a stored file's bytes stream into. */
export interface StoredFileResponse extends HeaderResponse {
  once(event: 'close', listener: () => void): unknown;
  destroy(): unknown;
}

/** What to send: the stored file's bytes, its headers, and how to name it in the log. */
interface StoredFileAnswer {
  stream: Readable;
  headers: Record<string, string>;
  /** Names the file in the log line when sending fails, e.g. "Download of document <id>". */
  describedAs: string;
  logger: Logger;
}

/**
 * Streams a stored file through the api (ADR 0005) as the answer, with its headers set first.
 * Storage failing mid-way is logged and cuts the connection (headers are already sent, so the
 * browser marks the file failed); a client that goes away releases the storage stream at once.
 */
export function streamStoredFile(
  response: StoredFileResponse,
  { stream, headers, describedAs, logger }: StoredFileAnswer,
): StreamableFile {
  for (const [name, value] of Object.entries(headers)) {
    response.setHeader(name, value);
  }
  response.once('close', () => stream.destroy());
  return new StreamableFile(stream).setErrorHandler((error) => {
    logger.error(`${describedAs} failed mid-way: ${error.stack ?? error.message}`);
    response.destroy();
  });
}
