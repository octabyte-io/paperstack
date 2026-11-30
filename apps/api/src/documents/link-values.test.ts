import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('link values on PUT /api/v1/documents/{id}/fields/{fieldId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, and a link field named Portal Link. */
  async function documentWithLink(): Promise<{ id: string; link: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return { id: String(id), link: await calls.addField('Portal Link', 'link') };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  const plainMessage =
    'Enter a web address starting with http:// or https://, like https://example.com.';

  it('makes a link field with POST /v1/fields', async () => {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Portal Link', type: 'link' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: expect.any(String) as unknown,
      name: 'Portal Link',
      type: 'link',
      documentCount: 0,
    });
  });

  it('saves " acme.com/docs " as https://acme.com/docs and answers the full address', async () => {
    const { id, link } = await documentWithLink();

    const saved = await calls.set(id, link, ' acme.com/docs ');

    expect(saved).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: link, value: 'https://acme.com/docs' }] },
    });
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: link, value: 'https://acme.com/docs' }],
    });
  });

  it.each(['http://intranet.local', 'http://192.168.1.10'])('accepts %s', async (address) => {
    const { id, link } = await documentWithLink();

    expect((await calls.set(id, link, address)).body).toMatchObject({
      values: [{ value: address }],
    });
  });

  it.each(['htp:/x', 'mailto:a@b.com', 'javascript:alert(1)'])(
    'refuses %s with the plain message, changing nothing',
    async (address) => {
      const { id, link } = await documentWithLink();

      expect(await calls.set(id, link, address)).toMatchObject(refused(plainMessage));
      expect((await calls.view(id)).body).toMatchObject({ values: [] });
    },
  );

  it('accepts 2,000 characters counted after https:// is added and refuses 2,001', async () => {
    const { id, link } = await documentWithLink();
    const typed = (length: number) => `acme.com/${'a'.repeat(length - 'https://acme.com/'.length)}`;

    expect((await calls.set(id, link, typed(2000))).body).toMatchObject({
      values: [{ value: `https://${typed(2000)}` }],
    });
    expect(await calls.set(id, link, typed(2001))).toMatchObject(
      refused('This link is too long (max 2,000 characters).'),
    );
  });

  it.each(['', '   '])('clears the link when sent %j', async (empty) => {
    const { id, link } = await documentWithLink();
    await calls.set(id, link, 'acme.com');

    expect(await calls.set(id, link, empty)).toMatchObject({ status: 200, body: { values: [] } });
  });

  it('refuses a value that is not a string, such as true, with the link message', async () => {
    const { id, link } = await documentWithLink();

    expect(await calls.set(id, link, true)).toMatchObject(refused(plainMessage));
  });

  it('keeps updated at when acme.com/docs is saved over https://acme.com/docs', async () => {
    const { id, link } = await documentWithLink();
    await calls.set(id, link, 'https://acme.com/docs');
    await harness.sql('update documents set updated_at = $2 where id = $1', [
      id,
      '2026-01-02T03:04:05Z',
    ]);
    const settled = (await calls.view(id)).body;

    expect(await calls.set(id, link, 'acme.com/docs')).toEqual({ status: 200, body: settled });
  });

  it('answers 404 document_not_found for a document in the Trash', async () => {
    const { id, link } = await documentWithLink();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    expect(await calls.set(id, link, 'acme.com')).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
  });
});
