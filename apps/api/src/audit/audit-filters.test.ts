import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntry } from './audit-entries.schemas.js';
import { emptyAuditLog } from '../testing/audit.js';
import { bearer } from '../testing/access-tokens.js';
import { addDocuments } from '../testing/documents.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** One entry to put straight into the log; anything left out is a tag System created. */
interface NewEntry {
  name: string;
  happenedAt?: string;
  activity?: string;
  doer?:
    | { kind: 'person'; userId: string }
    | { kind: 'system' | 'not_signed_in' }
    | { kind: 'plugin'; name: string; displayName: string; version: string };
  subject?: { kind: string; id: string };
  causedBy?: string;
  startedCount?: number;
}

describe('GET /api/v1/audit-entries with filters', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let admin: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Sara Ali',
      email: 'sara@example.com',
    });
    admin = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Puts `entry` into the owner's organization's log, straight into the database; answers its id. */
  async function add(entry: NewEntry): Promise<string> {
    const doer = entry.doer ?? { kind: 'system' };
    const plugin = doer.kind === 'plugin' ? doer : undefined;
    const [row] = await harness.sql(
      `insert into audit_entries (organization_id, happened_at, activity, doer_kind, doer_user_id,
                                  subject_kind, subject_id, subject_name, caused_by, started_count,
                                  doer_name, doer_plugin_name, doer_plugin_version)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning id::text`,
      [
        harness.owner.organizationId,
        entry.happenedAt ?? '2026-10-01T09:00:00Z',
        entry.activity ?? 'tag.created',
        doer.kind,
        doer.kind === 'person' ? doer.userId : null,
        entry.subject?.kind ?? 'tag',
        entry.subject?.id ?? crypto.randomUUID(),
        entry.name,
        entry.causedBy ?? null,
        entry.startedCount ?? 0,
        plugin?.displayName ?? null,
        plugin?.name ?? null,
        plugin?.version ?? null,
      ],
    );
    return String(row?.id);
  }

  async function get(query: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/audit-entries?${query}`, {
      headers: { cookie },
    });
    return {
      status: response.status,
      body: (await response.json()) as { items: AuditEntry[]; nextCursor: string | null },
    };
  }

  /** The names of the entries the filters in `query` list, newest first, reading every page. */
  async function names(query: string, { limit = 100, cookie = harness.cookie } = {}) {
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const paging = `limit=${String(limit)}${cursor === null ? '' : `&cursor=${cursor}`}`;
      const { status, body } = await get(`${query}&${paging}`, cookie);
      expect(status).toBe(200);
      found.push(...body.items.map((item) => item.subject.name));
      cursor = body.nextCursor;
    } while (cursor !== null);
    return found;
  }

  describe('doer', () => {
    beforeEach(async () => {
      await add({ name: 'By Ann', doer: { kind: 'person', userId: harness.owner.userId } });
      await add({ name: 'By Sara', doer: { kind: 'person', userId: admin.userId } });
      await add({ name: 'By System', doer: { kind: 'system' } });
      await add({ name: 'Not signed in', doer: { kind: 'not_signed_in' } });
    });

    it('lists what one person did, by user id', async () => {
      expect(await names(`doer=${admin.userId}`)).toEqual(['By Sara']);
      expect(await names(`doer=${admin.userId.toUpperCase()}`)).toEqual(['By Sara']);
    });

    it('reads me as whoever asks', async () => {
      expect(await names('doer=me')).toEqual(['By Ann']);
      expect(await names('doer=me', { cookie: admin.cookie })).toEqual(['By Sara']);
    });

    it('reads me as nobody for a plugin, which has no person behind it, not even its installer', async () => {
      const token = await addPluginToken(harness, { scopes: ['audit:read'] });
      const response = await fetch(`${harness.url}/api/v1/audit-entries?doer=me`, {
        headers: bearer(token),
      });

      expect(response.status).toBe(200);
      expect(((await response.json()) as { items: AuditEntry[] }).items).toEqual([]);
    });

    it('lists what System did, and what someone not signed in did', async () => {
      expect(await names('doer=system')).toEqual(['By System']);
      expect(await names('doer=not_signed_in')).toEqual(['Not signed in']);
    });

    it('lists what one plugin did by its fixed name, unchecked, over every version', async () => {
      // Nothing is installed: the plugin was uninstalled, and reinstalled at a new version later.
      const autoTag = { kind: 'plugin', name: 'auto-tag', displayName: 'Auto-tag' } as const;
      await add({ name: 'Before', doer: { ...autoTag, version: '1.0.0' } });
      await add({
        name: 'After',
        happenedAt: '2026-10-02T09:00:00Z',
        doer: { ...autoTag, version: '1.2.0' },
      });
      await add({
        name: 'By Robot',
        doer: { kind: 'plugin', name: 'robot', displayName: 'Robot', version: '1.0.0' },
      });

      expect(await names('doer=plugin:auto-tag')).toEqual(['After', 'Before']);
      expect(await names('doer=plugin:robot')).toEqual(['By Robot']);
      expect(await names('doer=plugin:never-installed')).toEqual([]);
      expect(await names(`doer=${admin.userId}`)).toEqual(['By Sara']);
    });
  });

  it('lists the entries of any of the activities named', async () => {
    await add({ name: 'Created', activity: 'tag.created' });
    await add({ name: 'Edited', activity: 'tag.edited' });
    await add({ name: 'Deleted', activity: 'tag.deleted' });

    expect(await names('activity=tag.edited')).toEqual(['Edited']);
    expect((await names('activity=tag.deleted&activity=tag.created')).sort()).toEqual([
      'Created',
      'Deleted',
    ]);
  });

  describe('from and to', () => {
    beforeEach(async () => {
      await add({ name: '30 Sep, 23:59 UTC', happenedAt: '2026-09-30T23:59:59.999Z' });
      // 23:30 on 1 October in Karachi (UTC+5).
      await add({ name: '1 Oct, 23:30 Karachi', happenedAt: '2026-10-01T18:30:00Z' });
      // 00:30 on 2 October in Karachi, still 1 October in UTC.
      await add({ name: '2 Oct, 00:30 Karachi', happenedAt: '2026-10-01T19:30:00Z' });
      await add({ name: '3 Oct, 00:00 UTC', happenedAt: '2026-10-03T00:00:00Z' });
    });

    it('keeps both days, reading them in UTC when no tz is sent', async () => {
      expect(await names('from=2026-10-01&to=2026-10-01')).toEqual([
        '2 Oct, 00:30 Karachi',
        '1 Oct, 23:30 Karachi',
      ]);
      expect(await names('from=2026-10-02')).toEqual(['3 Oct, 00:00 UTC']);
      expect(await names('to=2026-09-30')).toEqual(['30 Sep, 23:59 UTC']);
    });

    it('reads the days in tz, so 23:30 in Karachi lands on its own day there', async () => {
      const karachi = 'tz=Asia%2FKarachi';

      // 23:59 UTC on 30 September is 04:59 on 1 October in Karachi.
      expect(await names(`from=2026-10-01&to=2026-10-01&${karachi}`)).toEqual([
        '1 Oct, 23:30 Karachi',
        '30 Sep, 23:59 UTC',
      ]);
      expect(await names(`from=2026-10-02&to=2026-10-02&${karachi}`)).toEqual([
        '2 Oct, 00:30 Karachi',
      ]);
      expect(await names(`to=2026-09-30&${karachi}`)).toEqual([]);
    });
  });

  it('lists what happened to one subject of any kind, its main subject only', async () => {
    const folderId = crypto.randomUUID();
    const organizationId = harness.owner.organizationId;
    await add({
      name: 'Folder Old',
      activity: 'folder.renamed',
      subject: { kind: 'folder', id: folderId },
    });
    await add({
      name: 'Other folder',
      activity: 'folder.renamed',
      subject: { kind: 'folder', id: crypto.randomUUID() },
    });
    await add({
      name: 'Acme Docs',
      activity: 'organization.edited',
      subject: { kind: 'organization', id: organizationId },
    });

    expect(await names(`subject=${folderId}`)).toEqual(['Folder Old']);
    expect(await names(`subject=${folderId.toUpperCase()}`)).toEqual(['Folder Old']);
    expect(await names(`subject=${organizationId}`)).toEqual(['Acme Docs']);
  });

  it("still finds a document's entries after it was renamed and deleted for good", async () => {
    const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const send = (method: string, path: string, body?: unknown) =>
      fetch(`${harness.url}${path}`, {
        method,
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    await send('PATCH', `/api/v1/documents/${documentId}`, { title: 'Invoice March' });
    await send('PATCH', `/api/v1/documents/${documentId}`, { title: 'Invoice April' });
    await add({
      name: 'Something else',
      activity: 'document.edited',
      subject: { kind: 'document', id: crypto.randomUUID() },
    });
    expect((await send('DELETE', `/api/v1/documents/${documentId}`)).ok).toBe(true);
    expect((await send('DELETE', `/api/v1/trash/${documentId}`)).ok).toBe(true);

    const { body } = await get(`subject=${documentId}`);

    expect(body.items.map(({ activity, subject }) => ({ activity, subject }))).toEqual([
      {
        activity: 'document.deleted_for_good',
        subject: { kind: 'document', id: documentId, name: 'Invoice April' },
      },
      {
        activity: 'document.trashed',
        subject: { kind: 'document', id: documentId, name: 'Invoice April' },
      },
      {
        activity: 'document.edited',
        subject: { kind: 'document', id: documentId, name: 'Invoice April' },
      },
      {
        activity: 'document.edited',
        subject: { kind: 'document', id: documentId, name: 'Invoice March' },
      },
    ]);
  });

  it('answers 400 validation_failed naming each bad filter', async () => {
    const refused = async (query: string) => {
      const { status, body } = await get(query);
      expect(status).toBe(400);
      expect(body).toMatchObject({ code: 'validation_failed' });
      return (body as unknown as { errors: { field: string }[] }).errors.map(({ field }) => field);
    };

    expect(await refused('doer=someone')).toEqual(['doer']);
    expect(await refused('doer=plugin:')).toEqual(['doer']);
    expect(await refused('activity=tag.created&activity=tag.renamed')).toEqual(['activity']);
    expect(await refused('from=2026-02-30')).toEqual(['from']);
    expect(await refused('to=yesterday')).toEqual(['to']);
    expect(await refused('from=2026-10-02&to=2026-10-01')).toEqual(['from']);
    expect(await refused('tz=Mars%2FOlympus')).toEqual(['tz']);
    expect(await refused('subject=not-an-id')).toEqual(['subject']);
    expect(await refused('causedBy=not-an-id')).toEqual(['causedBy']);
    expect(await refused('doer=me&doer=system')).toEqual(['doer']);
  });

  it('applies every filter together', async () => {
    const subjectId = crypto.randomUUID();
    const ann = { kind: 'person', userId: harness.owner.userId } as const;
    const match = { activity: 'tag.edited', doer: ann, subject: { kind: 'tag', id: subjectId } };
    await add({ name: 'Match', happenedAt: '2026-10-05T12:00:00Z', ...match });
    await add({ name: 'Other day', happenedAt: '2026-10-07T12:00:00Z', ...match });
    await add({
      name: 'Other activity',
      happenedAt: '2026-10-05T12:00:00Z',
      ...match,
      activity: 'tag.created',
    });
    await add({
      name: 'Other doer',
      happenedAt: '2026-10-05T12:00:00Z',
      ...match,
      doer: { kind: 'system' },
    });
    await add({
      name: 'Other subject',
      happenedAt: '2026-10-05T12:00:00Z',
      ...match,
      subject: { kind: 'tag', id: crypto.randomUUID() },
    });

    expect(
      await names(
        `doer=me&activity=tag.edited&activity=tag.deleted&from=2026-10-04&to=2026-10-06&tz=Asia%2FKarachi&subject=${subjectId}`,
      ),
    ).toEqual(['Match']);
  });

  it('pages with filters on, with no repeats and no gaps', async () => {
    for (let n = 1; n <= 7; n += 1) {
      await add({
        name: `Edited ${String(n)}`,
        activity: 'tag.edited',
        happenedAt: `2026-10-0${String((n % 3) + 1)}T09:00:00Z`,
      });
      await add({ name: `Created ${String(n)}`, activity: 'tag.created' });
    }
    const all = await names('activity=tag.edited');

    expect([...all].sort()).toEqual(Array.from({ length: 7 }, (_, n) => `Edited ${String(n + 1)}`));
    for (const limit of [1, 2, 3])
      expect(await names('activity=tag.edited', { limit })).toEqual(all);
  });

  describe('bulk work', () => {
    const ann = () => ({ kind: 'person', userId: harness.owner.userId }) as const;
    let starterId: string;
    let documentIds: string[];

    beforeEach(async () => {
      const happenedAt = '2026-10-02T09:00:00Z';
      await add({ name: 'Earlier', happenedAt: '2026-10-01T09:00:00Z' });
      starterId = await add({
        name: 'Emptied the trash',
        happenedAt,
        activity: 'trash.emptied',
        doer: ann(),
        subject: { kind: 'organization', id: harness.owner.organizationId },
        startedCount: 3,
      });
      documentIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      for (const [n, id] of documentIds.entries()) {
        await add({
          name: `Document ${String(n + 1)}`,
          happenedAt,
          activity: 'document.deleted_for_good',
          doer: ann(),
          subject: { kind: 'document', id },
          causedBy: starterId,
        });
      }
      await add({ name: 'Later', happenedAt: '2026-10-03T09:00:00Z' });
    });

    it('folds the entries a listed entry started under it', async () => {
      for (const limit of [1, 2, 100]) {
        expect(await names('', { limit })).toEqual(['Later', 'Emptied the trash', 'Earlier']);
      }
      expect(await names('doer=me')).toEqual(['Emptied the trash']);
      expect(await names('activity=trash.emptied&activity=document.deleted_for_good')).toEqual([
        'Emptied the trash',
      ]);
    });

    it('shows a started entry with its causedBy when its starter is not listed', async () => {
      const { body } = await get(`subject=${documentIds[1] ?? ''}`);

      expect(body.items).toEqual([
        expect.objectContaining({
          subject: expect.objectContaining({ name: 'Document 2' }) as unknown,
          causedBy: starterId,
        }),
      ]);
      expect((await names('activity=document.deleted_for_good')).sort()).toEqual([
        'Document 1',
        'Document 2',
        'Document 3',
      ]);
    });

    it('always lists the started entries with causedBy, never folded', async () => {
      const started = ['Document 3', 'Document 2', 'Document 1'];

      expect(await names(`causedBy=${starterId}`)).toEqual(started);
      expect(await names(`causedBy=${starterId.toUpperCase()}`, { limit: 1 })).toEqual(started);
      expect(await names(`causedBy=${starterId}&subject=${documentIds[0] ?? ''}`)).toEqual([
        'Document 1',
      ]);
      expect(await names(`causedBy=${crypto.randomUUID()}`)).toEqual([]);
    });
  });
});
