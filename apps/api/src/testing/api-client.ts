import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PaperStack } from '@octabyte-io/paperstack-api-client';
import type { Scope } from '../roles/scopes.js';
import { addAccessToken } from './access-tokens.js';
import { startUploadHarness } from './upload-harness.js';

/**
 * The real api on a fresh database, called the way a script calls it: through the published api
 * client with a real access token of Ann Lee (owner of Acme Docs). `clientWith(scopes)` makes a
 * client whose token holds only `scopes` (every scope when left out); `folder` is an empty folder on
 * disk for the files a script reads and writes, removed by `stop()`.
 */
export async function startClientHarness() {
  const harness = await startUploadHarness();
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-client-'));

  async function clientWith(scopes?: readonly Scope[]): Promise<PaperStack> {
    const { token } = await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
      ...(scopes ? { scopes } : {}),
    });
    return new PaperStack({ url: harness.url, token });
  }

  return {
    ...harness,
    folder,
    clientWith,
    async stop(): Promise<void> {
      await rm(folder, { recursive: true, force: true });
      await harness.stop();
    },
  };
}

/**
 * Everything `items` gives, such as `ps.paginate(...)`, in order (`Array.fromAsync`, which the api's
 * es2024 types don't hold).
 */
export async function allOf<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** Every byte of a file answer's (or any) stream. */
export async function bytesOf(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(body).arrayBuffer());
}
