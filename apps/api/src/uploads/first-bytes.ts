import { Readable } from 'node:stream';

/** The start of a stream, and the same stream again from byte 0. */
interface FirstBytes {
  /** Up to the bytes asked for; the whole stream when it is shorter. */
  sample: Buffer;
  /** Whether the sample holds the whole stream. */
  whole: boolean;
  /** Every byte of the stream from the first, the sample included. */
  stream: Readable;
}

/**
 * Reads the first `size` bytes of `stream` (or all of it, when shorter) without losing any: the
 * answer's `stream` gives the sample again, then the rest. Rejects if the stream fails or closes
 * before then.
 */
export function firstBytes(stream: Readable, size: number): Promise<FirstBytes> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let length = 0;

    const stop = () => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      length += chunk.length;
      if (length < size) return;
      stream.pause();
      stop();
      const sample = Buffer.concat(chunks);
      // Puts the bytes read back in front, so whoever reads the stream next starts at byte 0.
      stream.unshift(sample);
      resolve({ sample: sample.subarray(0, size), whole: false, stream });
    };
    const onEnd = () => {
      stop();
      const sample = Buffer.concat(chunks);
      resolve({ sample, whole: true, stream: Readable.from([sample]) });
    };
    const onError = (error: unknown) => {
      stop();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const onClose = () => {
      onError(new Error('The stream closed before its first bytes were read'));
    };

    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
    stream.on('close', onClose);
    // Flows even when an earlier read of its first bytes paused it.
    stream.resume();
  });
}
