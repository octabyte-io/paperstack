import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import type { FileAnswer } from '../file-answer.js';

/**
 * Streams a file answer (`ps.documents.download(...)` and the like) straight to disk at `path`,
 * piece by piece as it arrives, so it never sits whole in memory. When the download breaks off or
 * is cancelled, the half-written file is removed and the error passes on.
 */
export async function saveToFile(download: Pick<FileAnswer, 'body'>, path: string): Promise<void> {
  try {
    await pipeline(
      Readable.fromWeb(download.body as NodeReadableStream<Uint8Array>),
      createWriteStream(path),
    );
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
}
