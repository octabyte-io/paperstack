import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestClock } from '../testing/test-clock.js';
import { readAuditLog } from '../testing/audit.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { AuditRecorder } from './recorder.js';

const chromeOnWindows =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// What every audit entry is made of, whatever its activity: who did it, from where, and the names
// as they were. Tags stand in for every recorded change.
describe('the parts of an audit entry', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();

  beforeAll(async () => {
    clock.set(new Date('2026-10-05T08:30:00.000Z'));
    harness = await startUploadHarness({ clock });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Creates a tag as the owner, sending `headers` too, and answers its id. */
  async function createTag(name: string, headers: Record<string, string> = {}): Promise<string> {
    const response = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ name, color: 'blue' }),
    });
    return ((await response.json()) as { id: string }).id;
  }

  it('names the signed-in person who did it, and the IP and browser of the request through a trusted proxy', async () => {
    // The test stands in for web, the one hop the api believes: it hands over the visitor's IP.
    const id = await createTag('Invoice', {
      'x-forwarded-for': '203.0.113.7',
      'user-agent': chromeOnWindows,
    });

    expect(await readAuditLog(harness.url, harness.cookie)).toEqual([
      {
        id: expect.any(String) as unknown,
        happenedAt: '2026-10-05T08:30:00.000Z',
        activity: 'tag.created',
        doer: {
          kind: 'person',
          userId: harness.owner.userId,
          name: 'Ann Lee',
          email: 'Ann@Example.com',
          pluginName: null,
          pluginVersion: null,
        },
        subject: { kind: 'tag', id, name: 'Invoice' },
        details: { color: 'blue' },
        causedBy: null,
        startedCount: 0,
        ip: '203.0.113.7',
        userAgent: chromeOnWindows,
        browser: 'Chrome',
        os: 'Windows',
        accessToken: null,
        throughPlugin: null,
        fromCommandLine: false,
      },
    ]);
  });

  it("keeps the request's own IP and user agent, not the ones the session was started with", async () => {
    await createTag('Invoice', { 'x-forwarded-for': '198.51.100.20', 'user-agent': 'curl/8.9.1' });

    const [entry] = await readAuditLog(harness.url, harness.cookie);

    expect(entry).toMatchObject({ ip: '198.51.100.20', userAgent: 'curl/8.9.1' });
  });

  it('keeps the names and the doer as they were after a later rename', async () => {
    const id = await createTag('Invoice');
    await harness.sql(`update users set name = 'Ann Smith', email = 'ann.smith@example.com'`);
    await fetch(`${harness.url}/api/v1/tags/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Receipt' }),
    });
    await fetch(`${harness.url}/api/v1/tags/${id}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    const entries = await readAuditLog(harness.url, harness.cookie);

    expect(
      entries.map(({ activity, doer, subject }) => [activity, doer.name, subject.name]).sort(),
    ).toEqual([
      ['tag.created', 'Ann Lee', 'Invoice'],
      ['tag.deleted', 'Ann Smith', 'Receipt'],
      ['tag.edited', 'Ann Smith', 'Receipt'],
    ]);
    expect(entries.find((entry) => entry.activity === 'tag.created')?.doer.email).toBe(
      'Ann@Example.com',
    );
  });

  it('names System or someone not signed in, with no person, when the recorder is used on a plain transaction', async () => {
    // As a command run outside the api does: its own connection and transaction, no Nest.
    const recorder = new AuditRecorder(clock);
    const db = drizzle(harness.databaseUrl);
    const { organizationId } = harness.owner;
    const subject = { kind: 'person' as const, id: harness.owner.userId, name: 'Ann Lee' };
    await db.transaction(async (tx) => {
      await recorder.record(
        tx,
        { organizationId, doer: { kind: 'system' }, origin: { ip: null, userAgent: null } },
        { activity: 'user.reset_link_printed', subject },
      );
      await recorder.record(
        tx,
        {
          organizationId,
          doer: { kind: 'not_signed_in' },
          origin: { ip: '192.0.2.4', userAgent: chromeOnWindows },
        },
        { activity: 'user.sign_in_failed', subject, details: { email: 'ann@example.com' } },
      );
    });
    await db.$client.end();

    const entries = await readAuditLog(harness.url, harness.cookie);

    expect(
      entries
        .map(({ activity, doer, ip, browser }) => ({ activity, doer, ip, browser }))
        .sort((a, b) => a.activity.localeCompare(b.activity)),
    ).toEqual([
      {
        activity: 'user.reset_link_printed',
        doer: {
          kind: 'system',
          userId: null,
          name: null,
          email: null,
          pluginName: null,
          pluginVersion: null,
        },
        ip: null,
        browser: null,
      },
      {
        activity: 'user.sign_in_failed',
        doer: {
          kind: 'not_signed_in',
          userId: null,
          name: null,
          email: null,
          pluginName: null,
          pluginVersion: null,
        },
        ip: '192.0.2.4',
        browser: 'Chrome',
      },
    ]);
  });

  it('saves the entries a starting entry started with it, pointing at it, and how many there were', async () => {
    const recorder = new AuditRecorder(clock);
    const db = drizzle(harness.databaseUrl);
    const { organizationId } = harness.owner;
    const started = Array.from({ length: 1500 }, (_, n) => ({
      activity: 'document.deleted_for_good' as const,
      subject: { kind: 'document' as const, id: `d${String(n)}`, name: `Scan ${String(n)}.pdf` },
      event: {},
    }));
    await db.transaction((tx) =>
      recorder.record(
        tx,
        { organizationId, doer: { kind: 'system' }, origin: { ip: null, userAgent: null } },
        {
          activity: 'trash.cleaned_up',
          subject: { kind: 'organization', id: organizationId, name: 'Acme Docs' },
          started,
        },
      ),
    );
    await db.$client.end();

    const rows = await harness.sql(
      `select activity, count(*)::int as count, max(started_count) as started_count,
              count(distinct caused_by)::int as starters, count(distinct happened_at)::int as moments
       from audit_entries group by activity order by activity`,
    );
    const [starter] = await harness.sql(
      `select (select count(*)::int from audit_entries where caused_by = s.id) as pointing
       from audit_entries s where activity = 'trash.cleaned_up'`,
    );

    expect(rows).toEqual([
      {
        activity: 'document.deleted_for_good',
        count: 1500,
        started_count: 0,
        starters: 1,
        moments: 1,
      },
      { activity: 'trash.cleaned_up', count: 1, started_count: 1500, starters: 0, moments: 1 },
    ]);
    expect(starter).toEqual({ pointing: 1500 });
  });
});
