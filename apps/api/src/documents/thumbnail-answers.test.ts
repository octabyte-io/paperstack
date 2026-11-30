import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sample, type SampleExtension } from '../testing/samples.js';
import { failThumbnail, moveAsNextVersion, putThumbnail } from '../testing/thumbnails.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('thumbnailUrl and thumbnailPending on document answers', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness({ env: { UPLOAD_ALLOWED_TYPES: 'png,docx' } });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads a sample file as the signed-in owner and answers the upload's answer. */
  async function upload(extension: SampleExtension = 'png', name = `File.${extension}`) {
    const type = extension === 'png' ? 'image/png' : docxType;
    const answer = await harness.upload([filePart(name, await sample(extension), type)]);
    expect(answer.status).toBe(201);
    return answer.body;
  }

  /** The thumbnail fields of one document, as the one-document answer and the list both show them. */
  async function thumbnailOf(id: string) {
    const headers = { cookie: harness.cookie };
    const one = await fetch(`${harness.url}/api/v1/documents/${id}`, { headers });
    const list = await fetch(`${harness.url}/api/v1/documents`, { headers });
    const single = (await one.json()) as Record<string, unknown>;
    const { items } = (await list.json()) as { items: Record<string, unknown>[] };
    const listed = items.find((item) => item.id === id);
    const fields = (body: Record<string, unknown> | undefined) => ({
      thumbnailUrl: body?.thumbnailUrl,
      thumbnailPending: body?.thumbnailPending,
    });
    expect(fields(listed)).toEqual(fields(single));
    return fields(single);
  }

  it('answers a fresh upload of a type that gets a thumbnail as pending', async () => {
    const body = await upload('png');

    expect(body).toMatchObject({ thumbnailUrl: null, thumbnailPending: true });
    expect(await thumbnailOf(String(body.id))).toEqual({
      thumbnailUrl: null,
      thumbnailPending: true,
    });
  });

  it('gives the thumbnail address once the thumbnail is ready', async () => {
    const id = String((await upload('png')).id);
    await putThumbnail(harness, id);

    const fields = await thumbnailOf(id);

    expect(fields).toEqual({
      thumbnailUrl: `/api/v1/documents/${id}/versions/1/thumbnail`,
      thumbnailPending: false,
    });
    const picture = await fetch(`${harness.url}${String(fields.thumbnailUrl)}`, {
      headers: { cookie: harness.cookie },
    });
    expect(picture.headers.get('content-type')).toBe('image/webp');
  });

  it('answers neither an address nor pending once making the thumbnail failed', async () => {
    const id = String((await upload('png')).id);
    await failThumbnail(harness, id);

    expect(await thumbnailOf(id)).toEqual({ thumbnailUrl: null, thumbnailPending: false });
  });

  it('answers neither an address nor pending for a type that never gets a thumbnail', async () => {
    const body = await upload('docx');

    expect(body).toMatchObject({ thumbnailUrl: null, thumbnailPending: false });
    expect(await thumbnailOf(String(body.id))).toEqual({
      thumbnailUrl: null,
      thumbnailPending: false,
    });
  });

  it("follows the current version: pending while the newest version's thumbnail is not made", async () => {
    const id = String((await upload('png', 'First.png')).id);
    await putThumbnail(harness, id);
    await moveAsNextVersion(harness, id, String((await upload('png', 'Second.png')).id));

    expect(await thumbnailOf(id)).toEqual({ thumbnailUrl: null, thumbnailPending: true });
  });

  it("follows the current version: the newest version's address once it is ready", async () => {
    const id = String((await upload('png', 'First.png')).id);
    await moveAsNextVersion(harness, id, String((await upload('png', 'Second.png')).id));
    await putThumbnail(harness, id, 2);

    expect(await thumbnailOf(id)).toEqual({
      thumbnailUrl: `/api/v1/documents/${id}/versions/2/thumbnail`,
      thumbnailPending: false,
    });
  });

  it('follows the current version: neither when the newest version is a type that never gets one', async () => {
    const id = String((await upload('png')).id);
    await putThumbnail(harness, id);
    await moveAsNextVersion(harness, id, String((await upload('docx')).id));

    expect(await thumbnailOf(id)).toEqual({ thumbnailUrl: null, thumbnailPending: false });
  });

  it('leaves both fields out of trash answers', async () => {
    const id = String((await upload('png')).id);
    await putThumbnail(harness, id);
    const trashed = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });
    expect(trashed.status).toBe(204);

    const response = await fetch(`${harness.url}/api/v1/trash`, {
      headers: { cookie: harness.cookie },
    });
    const { items } = (await response.json()) as { items: Record<string, unknown>[] };

    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty('thumbnailUrl');
    expect(items[0]).not.toHaveProperty('thumbnailPending');
  });
});
