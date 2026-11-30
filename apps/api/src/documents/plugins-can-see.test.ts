import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// The document answer's one yes/no "plugins can see it" flag (ADR 0111): plugin entries never show
// on a document the plugin can't see, which is a limited document or one inside a limited folder,
// however deep (ADR 0061).
describe('whether plugins can see a document, as its answers say', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let open: string;
  let inOpenFolder: string;
  let limitedDocument: string;
  let deepInLimited: string;
  let payroll: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const sales = await make('/api/v1/folders', { name: 'Sales', parentId: null });
    const hr = await make('/api/v1/folders', { name: 'HR', parentId: null });
    payroll = await make('/api/v1/folders', { name: 'Payroll', parentId: hr });
    open = await upload('Top.png');
    inOpenFolder = await upload('Sales.png', sales);
    limitedDocument = await upload('Secret.png', sales);
    await limitFolder(harness.url, harness.cookie, hr, []);
    deepInLimited = await upload('Payslip.png', payroll);
    await limitDocument(harness.url, harness.cookie, limitedDocument, []);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes something with a JSON `POST` as the owner, which must succeed, and answers its id. */
  async function make(path: string, body: unknown): Promise<string> {
    const answer = await callApi(harness.url, harness.cookie, 'POST', path, body);
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** Uploads one PNG as the owner, into `folderId` when given, and answers the document's id. */
  async function upload(name: string, folderId?: string): Promise<string> {
    const answer = await harness.upload(
      [filePart(name, await sample('png'), 'image/png')],
      folderId === undefined ? '' : `?folder=${folderId}`,
    );
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  }

  /** The flag the one-document answer gives document `id`. */
  async function flagOf(id: string): Promise<unknown> {
    const answer = await callApi(harness.url, harness.cookie, 'GET', `/api/v1/documents/${id}`);
    return (JSON.parse(answer.text) as { pluginsCanSee: unknown }).pluginsCanSee;
  }

  it('says yes for a document at the top or in an open folder', async () => {
    expect(await flagOf(open)).toBe(true);
    expect(await flagOf(inOpenFolder)).toBe(true);
  });

  it('says no for a limited document, and for one in a folder inside a limited folder', async () => {
    expect(await flagOf(limitedDocument)).toBe(false);
    expect(await flagOf(deepInLimited)).toBe(false);
  });

  it('says the same in the list and in the upload answer', async () => {
    const list = await callApi(harness.url, harness.cookie, 'GET', '/api/v1/documents');
    const items = (JSON.parse(list.text) as { items: { id: string; pluginsCanSee: boolean }[] })
      .items;
    expect(Object.fromEntries(items.map((item) => [item.id, item.pluginsCanSee]))).toEqual({
      [open]: true,
      [inOpenFolder]: true,
      [limitedDocument]: false,
      [deepInLimited]: false,
    });
    const uploaded = await harness.upload(
      [filePart('Another.png', await sample('png'), 'image/png')],
      `?folder=${payroll}`,
    );
    expect(uploaded.body).toMatchObject({ pluginsCanSee: false });
  });
});
