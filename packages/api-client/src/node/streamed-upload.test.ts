// Cross-cutting, so named for the behaviour: an upload made with fileFromPath, sent by the client.
// An upload through Node's own `fetch` to a real HTTP server: the streamed body arrives whole, with
// its size sent up front rather than in chunks.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PaperStack } from '../index.js';
import { fileFromPath } from './index.js';

interface Received {
  headers: IncomingHttpHeaders;
  body: Buffer;
}

let folder: string;
let server: Server;
let received: Received[];
let url: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'paperstack-api-client-'));
  received = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({ headers: request.headers, body: Buffer.concat(chunks) });
      response.writeHead(201, { 'content-type': 'application/json' }).end('{"id":"d1"}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(folder, { recursive: true, force: true });
});

describe('a streamed upload through Node’s fetch', () => {
  it('reaches the server whole, with Content-Length and no chunked encoding', async () => {
    const path = join(folder, 'Invoice March.pdf');
    const bytes = Buffer.alloc(3 * 1024 * 1024, 'PaperStack ');
    await writeFile(path, bytes);
    const ps = new PaperStack({ url, token: 'pst_example' });

    await expect(
      ps.documents.upload({ body: { file: await fileFromPath(path) } }),
    ).resolves.toEqual({ id: 'd1' });

    const [{ headers, body } = { headers: {}, body: Buffer.alloc(0) }] = received;
    expect(headers['content-length']).toBe(String(body.length));
    expect(headers['transfer-encoding']).toBeUndefined();
    expect(headers.authorization).toBe('Bearer pst_example');
    const text = body.toString('latin1');
    expect(text).toContain('filename="Invoice March.pdf"');
    expect(body.indexOf(bytes)).toBeGreaterThan(0);
  });
});
