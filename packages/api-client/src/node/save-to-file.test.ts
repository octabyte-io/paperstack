import { randomBytes } from 'node:crypto';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PaperStack } from '../index.js';
import { saveToFile } from './index.js';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'paperstack-api-client-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** A client whose every call is answered by `answer()`. */
const clientAnswering = (answer: () => Response) =>
  new PaperStack({ url: 'https://dms.example.com', fetch: () => Promise.resolve(answer()) });

/** `bytes` sent in pieces of 64 KiB, as a big download arrives. */
function piecesOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(at, at + 64 * 1024));
      at += 64 * 1024;
    },
  });
}

describe('saveToFile', () => {
  it('writes a download to disk byte for byte', async () => {
    const bytes = new Uint8Array(randomBytes(3 * 1024 * 1024 + 7));
    const ps = clientAnswering(
      () =>
        new Response(piecesOf(bytes), {
          headers: { 'content-disposition': 'attachment; filename="Invoice March.pdf"' },
        }),
    );
    const download = await ps.documents.download({ path: { id: 'd1' } });
    const path = join(folder, download.fileName ?? 'download');

    await saveToFile(download, path);

    expect(path.endsWith('Invoice March.pdf')).toBe(true);
    expect(Buffer.compare(await readFile(path), Buffer.from(bytes))).toBe(0);
  });

  it('writes an empty file for an empty download', async () => {
    const ps = clientAnswering(() => new Response(null));
    const path = join(folder, 'empty.txt');

    await saveToFile(await ps.documents.download({ path: { id: 'd1' } }), path);

    expect(await readFile(path, 'utf8')).toBe('');
  });

  it('fails and leaves no half-written file when the download breaks off', async () => {
    let sent = 0;
    const breaking = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 3) controller.error(new TypeError('terminated'));
        else controller.enqueue(new Uint8Array(1024));
      },
    });
    const ps = clientAnswering(() => new Response(breaking));
    const path = join(folder, 'broken.pdf');

    await expect(
      saveToFile(await ps.documents.download({ path: { id: 'd1' } }), path),
    ).rejects.toThrow('terminated');

    await expect(access(path)).rejects.toThrow(expect.objectContaining({ code: 'ENOENT' }));
  });
});
