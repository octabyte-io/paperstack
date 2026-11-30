import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sample } from '../testing/samples.js';
import { putThumbnail } from '../testing/thumbnails.js';
import { callApi, limitFolder, type RawAnswer } from '../testing/folder-access.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { valueCalls } from '../testing/fields.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// "HR" is limited to Sara, and "HR/Payroll" follows it; "Sales" is open. Ali, a Member, and Vera,
// a Viewer, are outside HR. The HR document has two versions and a thumbnail.
describe("a limited folder's documents, as people outside it and on it see them", () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookies: Record<'admin' | 'sara' | 'ali' | 'vera', string>;
  let sara: Awaited<ReturnType<typeof addPerson>>;
  let values: ReturnType<typeof valueCalls>;
  let hrDocument: string;
  let payrollDocument: string;
  let salesDocument: string;
  let tag: string;
  let field: string;
  let people: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    values = valueCalls(harness);
    const person = async (role: 'admin' | 'member' | 'viewer', name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
    const admin = await person('admin', 'Ada Admin', 'ada@example.com');
    sara = await person('member', 'Sara Khan', 'sara@example.com');
    const ali = await person('member', 'Ali Raza', 'ali@example.com');
    const vera = await person('viewer', 'Vera Stone', 'vera@example.com');
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
      vera: await signIn(harness.url, vera),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    const hr = await make('/api/v1/folders', { name: 'HR', parentId: null });
    const payroll = await make('/api/v1/folders', { name: 'Payroll', parentId: hr });
    const sales = await make('/api/v1/folders', { name: 'Sales', parentId: null });
    await upload('Top.png');
    salesDocument = await upload('Sales.png', sales);
    hrDocument = await upload('Contract.png', hr);
    payrollDocument = await upload('Payslip.png', payroll);
    const second = await harness.addVersion(hrDocument, [
      filePart('Contract.png', await sample('png'), 'image/png'),
    ]);
    expect(second.status).toBe(201);
    await putThumbnail(harness, hrDocument);
    await putThumbnail(harness, salesDocument);
    tag = await make('/api/v1/tags', { name: 'Salary' });
    field = await values.addField('Notes', 'text');
    people = await values.addField('Owner', 'user');
    await values.set(hrDocument, people, [sara.userId]);
    await values.set(salesDocument, people, [sara.userId]);
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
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

  /** Calls `path` on the api as `cookie`. */
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    callApi(harness.url, cookie, method, path, body);

  /** Every read of one document, as `cookie` calls it for document `id`. */
  const reads: [string, (cookie: string, id: string) => Promise<RawAnswer>][] = [
    ['its details', (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}`)],
    ['its preview', (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/preview`)],
    ['its download', (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/download`)],
    [
      'its thumbnail',
      (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/versions/1/thumbnail`),
    ],
    [
      'its version history',
      (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/versions`),
    ],
    [
      "a version's download",
      (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/versions/1/download`),
    ],
    [
      "a version's preview",
      (cookie, id) => call(cookie, 'GET', `/api/v1/documents/${id}/versions/1/preview`),
    ],
  ];

  /** Every change to one document, as `cookie` sends it for document `id`. */
  const writes: [string, (cookie: string, id: string) => Promise<RawAnswer>][] = [
    [
      'an edit',
      (cookie, id) => call(cookie, 'PATCH', `/api/v1/documents/${id}`, { title: 'Leaked' }),
    ],
    [
      'a move to the top',
      (cookie, id) => call(cookie, 'PATCH', `/api/v1/documents/${id}`, { folderId: null }),
    ],
    ['adding a tag', (cookie, id) => call(cookie, 'PUT', `/api/v1/documents/${id}/tags/${tag}`)],
    [
      'taking a tag off',
      (cookie, id) => call(cookie, 'DELETE', `/api/v1/documents/${id}/tags/${tag}`),
    ],
    [
      'tagging in bulk',
      (cookie, id) =>
        call(cookie, 'POST', '/api/v1/documents/tags', { documentIds: [id], add: [tag] }),
    ],
    [
      'setting a field value',
      (cookie, id) =>
        call(cookie, 'PUT', `/api/v1/documents/${id}/fields/${field}`, { value: 'Leaked' }),
    ],
    [
      'clearing a field value',
      (cookie, id) => call(cookie, 'DELETE', `/api/v1/documents/${id}/fields/${people}`),
    ],
    [
      'adding a version',
      async (cookie, id) => {
        const { body, contentType } = multipart([filePart('New.txt', 'hello', 'text/plain')]);
        const response = await fetch(`${harness.url}/api/v1/documents/${id}/versions`, {
          method: 'POST',
          headers: { cookie, 'content-type': contentType },
          body,
        });
        return { status: response.status, text: await response.text() };
      },
    ],
    [
      'restoring a version',
      (cookie, id) => call(cookie, 'POST', `/api/v1/documents/${id}/versions/1/restore`),
    ],
  ];

  /** What a hidden write could have changed: the documents, their versions, tags, values, the log. */
  const state = () =>
    harness.sql(
      `select (select json_agg(d order by id) from documents d) as documents,
              (select json_agg(v order by id) from document_versions v) as versions,
              (select json_agg(t) from document_tags t) as tags,
              (select json_agg(t) from document_text_values t) as texts,
              (select json_agg(u order by user_id) from document_user_values u) as users,
              (select count(*)::int from audit_entries) as entries`,
    );

  it.each(reads)(
    'answers Ali %s of a hidden document byte for byte as for a missing one',
    async (_, read) => {
      const missing = await read(cookies.ali, unknownId);

      expect(missing.status).toBe(404);
      expect(await read(cookies.ali, hrDocument)).toEqual(missing);
      expect(await read(cookies.ali, payrollDocument)).toEqual(missing);
    },
  );

  it.each(writes)(
    'answers Ali %s on a hidden document byte for byte as for a missing one, changing nothing',
    async (_, write) => {
      const before = { state: await state(), stored: await harness.storedKeys() };
      const missing = await write(cookies.ali, unknownId);

      // A bulk change names the ids it didn't find: the hidden one's in place of the missing one.
      const asMissing = async (id: string) => {
        const answer = await write(cookies.ali, id);
        return { ...answer, text: answer.text.replaceAll(id, unknownId) };
      };
      const hidden = [await asMissing(hrDocument), await asMissing(payrollDocument)];

      expect(missing.status).toBe(404);
      expect(hidden).toEqual([missing, missing]);
      expect({ state: await state(), stored: await harness.storedKeys() }).toEqual(before);
    },
  );

  it('checks the role first: a Viewer outside HR is refused an edit of a hidden document', async () => {
    const answer = await call(cookies.vera, 'PATCH', `/api/v1/documents/${hrDocument}`, {
      title: 'Leaked',
    });

    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.text)).toMatchObject({ code: 'not_allowed' });
  });

  it.each(reads)('lets Ali read %s of a document he can see', async (_, read) => {
    expect((await read(cookies.ali, salesDocument)).status).toBe(200);
  });

  it.each([['sara'], ['admin'], ['owner']] as const)(
    'lets %s read and change every hidden document as before (bar a widening move for a Member)',
    async (who) => {
      const cookie = who === 'owner' ? harness.cookie : cookies[who];
      for (const [, read] of reads) expect((await read(cookie, hrDocument)).status).toBe(200);
      const posts = new Set(['adding a version', 'restoring a version']);
      // A Member can't let more people see it: moving it out of HR is left to the Owner and Admins.
      const widening = who === 'sara' ? 'a move to the top' : undefined;
      for (const [name, write] of writes) {
        const answer = await write(cookie, hrDocument);
        const status = name === widening ? 403 : posts.has(name) ? 201 : 200;
        expect([name, answer.status]).toEqual([name, status]);
      }
    },
  );

  describe('the documents list', () => {
    /** Every page of the documents list as `cookie` sees it, `limit` at a time, as titles. */
    async function pages(cookie: string, query = '') {
      const seen: string[][] = [];
      let cursor: string | null = null;
      do {
        const after: string = cursor === null ? '' : `&cursor=${cursor}`;
        const answer = await call(cookie, 'GET', `/api/v1/documents?limit=1${query}${after}`);
        expect(answer.status).toBe(200);
        const page = JSON.parse(answer.text) as {
          items: { title: string }[];
          nextCursor: string | null;
        };
        seen.push(page.items.map(({ title }) => title));
        cursor = page.nextCursor;
      } while (cursor !== null);
      return seen;
    }

    it('leaves hidden documents out for Ali, every page still full', async () => {
      expect(await pages(cookies.ali)).toEqual([['Sales'], ['Top']]);
    });

    it('shows every document to Sara and the Admins', async () => {
      const all = [['Payslip'], ['Contract'], ['Sales'], ['Top']];

      expect(await pages(cookies.sara)).toEqual(all);
      expect(await pages(cookies.admin)).toEqual(all);
    });

    it('shows the user field values naming Sara only on documents Ali can see', async () => {
      const answer = await call(cookies.ali, 'GET', '/api/v1/documents');
      const { items } = JSON.parse(answer.text) as {
        items: { title: string; values: { fieldId: string }[] }[];
      };

      expect(items.map(({ title, values: shown }) => [title, shown.length])).toEqual([
        ['Sales', 1],
        ['Top', 0],
      ]);
      expect(answer.text).not.toContain('Contract');
    });
  });
});
