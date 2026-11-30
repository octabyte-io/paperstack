import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { putFileText } from '../testing/file-texts.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { handInText, keptTexts, readText } from '../testing/plugin-texts.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// The plugin text door (ADR 0116): a plugin hands PaperStack words for a version, kept as its own
// row beside the file text (ADR 0114), and read back by whoever may read the file text.
describe('PUT /api/v1/documents/{id}/versions/{number}/plugin-text', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** The token of `ocr`, a plugin holding `documents:write`. */
  let ocr: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    ocr = await addPluginToken(harness, { name: 'ocr', scopes: ['documents:write'] });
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

  /** Hands in `text` for version `number` of document `id` as `token`'s plugin (OCR's). */
  const handIn = (id: string, text: unknown, { number = '1', token = ocr } = {}) =>
    handInText(harness.url, id, text, { number, headers: bearer(token) });

  /** Reads `path` (after `/api/v1/documents/`) as the Owner: its body. */
  const read = async (path: string) => (await readText(harness.url, harness.cookie, path)).body;

  /** The `version.text_saved` entries written: their doer, subject and details. */
  const entries = () =>
    harness.sql(
      `select doer_kind, doer_plugin_name, subject_kind, subject_id, details from audit_entries
       where activity = 'version.text_saved' order by happened_at`,
    );

  /** The `version.text_saved` events sent: their name and data. */
  const events = () =>
    harness.sql(
      `select name, data from events where name = 'version.text_saved' order by happened_at`,
    );

  it('keeps the words a plugin hands in, and both text reads give them back beside the file text', async () => {
    const id = await uploaded();

    const answer = await handIn(id, 'STARBUCKS  Total 4.50');

    expect(answer).toEqual({
      status: 200,
      body: { plugin: 'ocr', cut: false, savedAt: expect.any(String) as unknown },
    });
    const pluginTexts = [
      { plugin: 'ocr', text: 'STARBUCKS Total 4.50', cut: false, savedAt: answer.body.savedAt },
    ];
    expect(await read(`${id}/text`)).toEqual({
      versionNumber: 1,
      state: 'not_read_yet',
      text: '',
      cut: false,
      pluginTexts,
    });
    expect(await read(`${id}/versions/1/text`)).toMatchObject({ pluginTexts });
  });

  it('gives an empty list when no plugin handed text in', async () => {
    const id = await uploaded();
    const [version] = await harness.sql('select id::text from document_versions');
    await putFileText(harness.databaseUrl, String(version?.id), 'Lease');

    expect(await read(`${id}/text`)).toEqual({
      versionNumber: 1,
      state: 'read',
      text: 'Lease',
      cut: false,
      pluginTexts: [],
    });
  });

  it('records each change as version.text_saved by the plugin, about the document, without the words, sending its event', async () => {
    const id = await uploaded();
    const [version] = await harness.sql('select id::text from document_versions');

    await handIn(id, 'Starbucks');

    expect(await entries()).toEqual([
      {
        doer_kind: 'plugin',
        doer_plugin_name: 'ocr',
        subject_kind: 'document',
        subject_id: id,
        details: { version: 1, cut: false },
      },
    ]);
    expect(await events()).toEqual([
      { name: 'version.text_saved', data: { versionId: version?.id, plugin: 'ocr' } },
    ]);
  });

  it('hands in for any version by its number, not only the current one', async () => {
    const id = await uploaded();
    const added = await harness.addVersion(id, [filePart('Receipt.txt', 'Newer', 'text/plain')]);
    expect(added.status).toBe(201);

    expect((await handIn(id, 'Starbucks', { number: '1' })).status).toBe(200);

    expect(await read(`${id}/versions/1/text`)).toMatchObject({
      pluginTexts: [{ plugin: 'ocr', text: 'Starbucks' }],
    });
    expect(await read(`${id}/text`)).toMatchObject({ versionNumber: 2, pluginTexts: [] });
  });

  it('replaces only its own text for the version, never the file text or another plugin’s', async () => {
    const id = await uploaded();
    const [version] = await harness.sql('select id::text from document_versions');
    await putFileText(harness.databaseUrl, String(version?.id), 'Typed words');
    const ai = await addPluginToken(harness, { name: 'ai', scopes: ['documents:write'] });
    await handIn(id, 'A summary', { token: ai });
    await handIn(id, 'Starbucks');

    const second = await handIn(id, 'Starbucks Coffee');

    expect(second.status).toBe(200);
    expect(await keptTexts(harness.databaseUrl)).toEqual([
      { source: 'file', pluginName: '', body: 'Typed words' },
      { source: 'plugin', pluginName: 'ai', body: 'A summary' },
      { source: 'plugin', pluginName: 'ocr', body: 'Starbucks Coffee' },
    ]);
    expect(await entries()).toHaveLength(3);
  });

  it('changes nothing when the same text comes again: no entry, no event, the same saved time', async () => {
    const id = await uploaded();
    const first = await handIn(id, 'Starbucks');

    const again = await handIn(id, 'Starbucks');

    expect(again).toEqual(first);
    expect(await entries()).toHaveLength(1);
    expect(await events()).toHaveLength(1);
  });

  it('keeps an empty text as a file read fine with no words', async () => {
    const id = await uploaded();

    expect((await handIn(id, '')).body).toMatchObject({ cut: false });

    expect(await read(`${id}/text`)).toMatchObject({
      pluginTexts: [{ plugin: 'ocr', text: '', cut: false }],
    });
  });

  it('cuts a text over 1,000,000 characters to its first 1,000,000, saying so', async () => {
    const id = await uploaded();

    const answer = await handIn(id, 'a'.repeat(1_000_010));

    expect(answer).toMatchObject({ status: 200, body: { cut: true } });
    const { pluginTexts } = (await read(`${id}/text`)) as { pluginTexts: { text: string }[] };
    expect(pluginTexts[0]?.text).toHaveLength(1_000_000);
    expect((await entries())[0]?.details).toEqual({ version: 1, cut: true });
  });

  it('refuses a body over 8 MB with 413 text_too_large, saving nothing', async () => {
    const id = await uploaded();

    const answer = await handIn(id, 'a'.repeat(8 * 1024 * 1024));

    expect(answer).toMatchObject({ status: 413, body: { code: 'text_too_large' } });
    expect(await keptTexts(harness.databaseUrl)).toEqual([]);
    expect(await entries()).toEqual([]);
  });

  it('takes a body just under 8 MB', async () => {
    const id = await uploaded();

    const answer = await handIn(id, 'word '.repeat(1_600_000));

    expect(answer).toMatchObject({ status: 200, body: { cut: true } });
  });

  it('refuses a body that is not just the text with 400 validation_failed', async () => {
    const id = await uploaded();

    expect(await handIn(id, 42)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });
});
