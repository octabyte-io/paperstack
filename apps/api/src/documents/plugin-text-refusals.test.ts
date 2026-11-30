import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { putInTrash } from '../testing/documents.js';
import { limitDocument } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText, keptTexts } from '../testing/plugin-texts.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// Who may hand in plugin text, and for what (ADR 0116): only a plugin's own token holding
// `documents:write`, for a version of a document it may see; every refusal changes nothing.
describe('handing in plugin text, refused', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const plugins = TestPluginsFolder.make();
  /** A document of the Owner's, open to plugins. */
  let id: string;

  beforeAll(async () => {
    await plugins.add('ocr', {
      manifest: testManifest('ocr', { scopes: ['documents:write'] }),
    });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: plugins.path } });
  });

  beforeEach(async () => {
    await harness.reset();
    id = await uploaded();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads a TXT as the Owner and answers the document's id. */
  async function uploaded() {
    const upload = await harness.upload([filePart('Receipt.txt', 'Some words', 'text/plain')]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  /** The plugin `ocr`'s token, its approval `scopes`. */
  const ocr = (scopes: Parameters<typeof addPluginToken>[1] = {}) =>
    addPluginToken(harness, { name: 'ocr', scopes: ['documents:write'], ...scopes });

  /** Status and problem code of handing in text for `id`'s version `number` with `headers`. */
  async function refusal(headers: Record<string, string>, documentId = id, number = '1') {
    const { status, body } = await handInText(harness.url, documentId, 'Starbucks', {
      number,
      headers,
    });
    return { status, code: body.code };
  }

  /** Whether anything was saved or recorded. */
  const written = async () => ({
    texts: await keptTexts(harness.databaseUrl),
    entries: await harness.sql(`select activity from audit_entries where activity like 'version%'`),
  });

  const nothing = { texts: [], entries: [] };

  it.each([
    ['a browser session', () => Promise.resolve({ cookie: harness.cookie })],
    [
      'a person’s access token holding every scope',
      async () =>
        bearer((await addAccessToken(harness.databaseUrl, harness.owner.membershipId)).token),
    ],
    [
      'a person’s call from the plugin’s own screen',
      async () => {
        await ocr();
        return { cookie: harness.cookie, 'paperstack-plugin': 'ocr' };
      },
    ],
  ])('refuses %s with 403 plugin_only', async (_, headersOf) => {
    expect(await refusal(await headersOf())).toEqual({ status: 403, code: 'plugin_only' });
    expect(await written()).toEqual(nothing);
  });

  it('refuses a plugin without documents:write with 403 insufficient_scope', async () => {
    const token = await ocr({ scopes: ['documents:read'] });

    expect(await refusal(bearer(token))).toEqual({ status: 403, code: 'insufficient_scope' });
    expect(await written()).toEqual(nothing);
  });

  it('answers a hidden, a trashed and an unknown document alike, 404 document_not_found, changing nothing', async () => {
    const token = bearer(await ocr());
    const hidden = await uploaded();
    await limitDocument(harness.url, harness.cookie, hidden, []);
    const trashed = await uploaded();
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-01T09:00:00Z');
    const answers = [];

    for (const target of [hidden, trashed, unknownId, 'not-an-id']) {
      answers.push(await handInText(harness.url, target, 'Starbucks', { headers: token }));
    }

    const missing = {
      status: 404,
      body: expect.objectContaining({ code: 'document_not_found' }) as unknown,
    };
    expect(answers).toEqual([missing, missing, missing, missing]);
    expect(new Set(answers.map(({ body }) => JSON.stringify(body))).size).toBe(1);
    expect(await written()).toEqual(nothing);
  });

  it('answers a version the document never had 404 version_not_found, changing nothing', async () => {
    const token = bearer(await ocr());

    expect(await refusal(token, id, '2')).toEqual({ status: 404, code: 'version_not_found' });
    expect(await refusal(token, id, '01')).toEqual({ status: 404, code: 'version_not_found' });
    expect(await written()).toEqual(nothing);
  });

  it('takes the plugin from its token, never from the body', async () => {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/versions/1/plugin-text`, {
      method: 'PUT',
      headers: { ...bearer(await ocr()), 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Starbucks', plugin: 'ai' }),
    });

    expect(response.status).toBe(400);
    expect(await written()).toEqual(nothing);
  });
});
