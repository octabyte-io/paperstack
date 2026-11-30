import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const notAllowed = {
  type: 'about:blank',
  title: 'Forbidden',
  status: 403,
  code: 'not_allowed',
  detail: "Your role doesn't allow this.",
};

const notFound = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'audit_entry_not_found',
  detail: 'This audit entry does not exist or you cannot see it.',
};

describe('GET /api/v1/audit-entries', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const cookies = {} as Record<'admin' | 'member' | 'viewer', string>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    for (const role of ['admin', 'member', 'viewer'] as const) {
      cookies[role] = await signIn(
        harness.url,
        await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
          email: `${role}@example.com`,
        }),
      );
    }
  });

  beforeEach(async () => {
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /**
   * Puts `count` entries (tags `<prefix> 1` to `<prefix> n` created by System) into `organizationId`'s
   * log at `happenedAt`, straight into the database, and answers their ids. With
   * `fromCommandLine`, they are marked as made on the server's command line.
   */
  async function addEntries(
    count: number,
    happenedAt: string,
    { prefix = 'Tag', organizationId = harness.owner.organizationId, fromCommandLine = false } = {},
  ): Promise<string[]> {
    const rows = await harness.sql(
      `insert into audit_entries (organization_id, happened_at, activity, doer_kind, subject_kind,
                                  subject_id, subject_name, from_command_line)
       select $1, $2, 'tag.created', 'system', 'tag', gen_random_uuid()::text, $3 || ' ' || n, $5
       from generate_series(1, $4::int) as n
       returning id::text`,
      [organizationId, happenedAt, prefix, count, fromCommandLine],
    );
    return rows.map((row) => String(row.id));
  }

  async function get(path: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}${path}`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Every entry of the log, following `nextCursor` with `limit`, as their subject names. */
  async function readAll(limit: number): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | null = null;
    do {
      const query = `limit=${String(limit)}${cursor === null ? '' : `&cursor=${cursor}`}`;
      const { body } = await get(`/api/v1/audit-entries?${query}`);
      const page = body as { items: { subject: { name: string } }[]; nextCursor: string | null };
      names.push(...page.items.map((item) => item.subject.name));
      cursor = page.nextCursor;
    } while (cursor !== null);
    return names;
  }

  it('lists the entries to the owner and to an admin, newest first', async () => {
    await addEntries(1, '2026-10-01T09:00:00Z', { prefix: 'Oldest' });
    await addEntries(1, '2026-10-03T09:00:00Z', { prefix: 'Newest' });
    await addEntries(1, '2026-10-02T09:00:00Z', { prefix: 'Middle' });

    for (const cookie of [harness.cookie, cookies.admin]) {
      const { status, body } = await get('/api/v1/audit-entries', cookie);

      expect(status).toBe(200);
      expect(body).toEqual({
        items: [
          expect.objectContaining({
            subject: { kind: 'tag', id: expect.any(String) as unknown, name: 'Newest 1' },
          }),
          expect.objectContaining({ happenedAt: '2026-10-02T09:00:00.000Z' }),
          expect.objectContaining({
            subject: expect.objectContaining({ name: 'Oldest 1' }) as unknown,
          }),
        ],
        nextCursor: null,
      });
    }
  });

  it('answers a Member and a Viewer 403 not_allowed on both audit endpoints', async () => {
    const [id = ''] = await addEntries(1, '2026-10-01T09:00:00Z');

    for (const cookie of [cookies.member, cookies.viewer]) {
      for (const path of ['/api/v1/audit-entries', `/api/v1/audit-entries/${id}`]) {
        expect(await get(path, cookie)).toEqual({ status: 403, body: notAllowed });
      }
    }
  });

  it('pages with a cursor through entries that share a time, with no repeats and no gaps', async () => {
    await addEntries(7, '2026-10-02T09:00:00Z', { prefix: 'Same moment' });
    await addEntries(2, '2026-10-01T09:00:00Z', { prefix: 'Earlier' });
    await addEntries(2, '2026-10-03T09:00:00Z', { prefix: 'Later' });
    const all = await readAll(100);

    expect(all).toHaveLength(11);
    expect(new Set(all).size).toBe(11);
    expect(all.slice(0, 2).sort()).toEqual(['Later 1', 'Later 2']);
    expect(all.slice(9).sort()).toEqual(['Earlier 1', 'Earlier 2']);
    for (const limit of [1, 2, 3]) expect(await readAll(limit)).toEqual(all);
  });

  it('sends 50 entries unless asked, at most 100, and never a total', async () => {
    await addEntries(101, '2026-10-01T09:00:00Z');

    const page = await get('/api/v1/audit-entries');
    const most = await get('/api/v1/audit-entries?limit=100');
    const tooMany = await get('/api/v1/audit-entries?limit=101');

    expect(Object.keys(page.body).sort()).toEqual(['items', 'nextCursor']);
    expect(page.body.items).toHaveLength(50);
    expect(most.body.items).toHaveLength(100);
    expect(tooMany).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
  });

  it("leaves out another organization's entries", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addEntries(1, '2026-10-01T09:00:00Z', {
      prefix: 'Theirs',
      organizationId: other.organizationId,
    });
    await addEntries(1, '2026-10-01T09:00:00Z', { prefix: 'Ours' });

    expect(await readAll(50)).toEqual(['Ours 1']);
  });

  it('answers one entry by its id, as the list shows it, with the event it sent (no longer kept here)', async () => {
    // Put straight into the database, the tag.created entry has no tag.created event stored.
    const [id = ''] = await addEntries(1, '2026-10-01T09:00:00Z');
    const { body: list } = await get('/api/v1/audit-entries');

    expect((list.items as object[])[0]).not.toHaveProperty('event');
    expect(await get(`/api/v1/audit-entries/${id}`)).toEqual({
      status: 200,
      body: { ...(list.items as object[])[0], event: { kept: false, name: 'tag.created' } },
    });
  });

  it("says whether each entry was made on the server's command line, in the list and alone", async () => {
    const [clicked = ''] = await addEntries(1, '2026-10-01T09:00:00Z', { prefix: 'Clicked' });
    const [typed = ''] = await addEntries(1, '2026-10-02T09:00:00Z', {
      prefix: 'Typed',
      fromCommandLine: true,
    });

    const { body } = await get('/api/v1/audit-entries');

    expect(body.items).toEqual([
      expect.objectContaining({ id: typed, fromCommandLine: true }),
      expect.objectContaining({ id: clicked, fromCommandLine: false }),
    ]);
    expect((await get(`/api/v1/audit-entries/${typed}`)).body).toMatchObject({
      fromCommandLine: true,
    });
    expect((await get(`/api/v1/audit-entries/${clicked}`)).body).toMatchObject({
      fromCommandLine: false,
    });
  });

  it("answers 404 for another organization's entry, an unknown id and a malformed one", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addEntries(1, '2026-10-01T09:00:00Z', {
      organizationId: other.organizationId,
    });

    for (const id of [theirs, '01900000-0000-7000-8000-000000000000', 'not-an-id']) {
      expect(await get(`/api/v1/audit-entries/${id}`)).toEqual({ status: 404, body: notFound });
    }
  });

  it('has no way to change or remove an entry: PATCH and DELETE answer 404 and leave it', async () => {
    const [id = ''] = await addEntries(1, '2026-10-01T09:00:00Z', { prefix: 'Kept' });

    for (const method of ['PATCH', 'DELETE']) {
      const response = await fetch(`${harness.url}/api/v1/audit-entries/${id}`, {
        method,
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ subjectName: 'Changed' }),
      });

      expect(response.status).toBe(404);
    }
    expect(await readAll(50)).toEqual(['Kept 1']);
  });
});
