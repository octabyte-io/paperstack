import { randomUUID } from 'node:crypto';
import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startClientHarness } from '../testing/api-client.js';

/** What a call threw, so a test can look at it whole. */
async function thrownBy(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    return error;
  }
  throw new Error('The call was not refused');
}

describe('refusals through the api client', () => {
  let harness: Awaited<ReturnType<typeof startClientHarness>>;

  beforeAll(async () => {
    harness = await startClientHarness();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('a document that does not exist comes back as a document_not_found PaperStackError', async () => {
    const ps = await harness.clientWith();

    const error = await thrownBy(ps.documents.get({ path: { id: randomUUID() } }));

    expect(error).toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({
      status: 404,
      code: 'document_not_found',
      problem: { status: 404, code: 'document_not_found' },
    });
    expect((error as PaperStackError).message).toMatch(/^document_not_found: /);
  });

  it("a token whose scopes don't hold the call comes back as an insufficient_scope PaperStackError", async () => {
    const ps = await harness.clientWith(['team:read']);

    const error = await thrownBy(ps.documents.list());

    expect(error).toBeInstanceOf(PaperStackError);
    expect(error).toMatchObject({
      status: 403,
      code: 'insufficient_scope',
      problem: { status: 403, code: 'insufficient_scope' },
    });
    expect((error as PaperStackError).headers.get('www-authenticate')).toContain(
      'error="insufficient_scope"',
    );
  });
});
