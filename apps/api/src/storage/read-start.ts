import type { Readable } from 'node:stream';

/** The first `limit` bytes of a stored file (all of it when shorter), leaving the rest unread. */
export async function readStart(stream: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    // Leaving the loop closes the stream.
    if (size >= limit) break;
  }
  return Buffer.concat(chunks).subarray(0, limit);
}
