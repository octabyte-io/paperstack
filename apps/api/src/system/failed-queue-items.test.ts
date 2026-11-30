import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { VersionJobKind } from '../queue/version-jobs.js';
import { emptyAuditLog } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { failVersionJob, queueOfKind } from '../testing/failed-jobs.js';
import { putFailedFileText, readFileText } from '../testing/file-texts.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { failThumbnail } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';
import { openVersionQueue } from '../testing/version-queue.js';
import { sentEvents } from '../testing/walk-events.js';

// Settings → System's failed items and Retry for thumbnails and file texts (ADR 0140): the failed
// jobs still kept, newest first, and Retry giving one, or all of a queue, 5 fresh tries.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** A call to the System queue api as `cookie`'s holder, answered as status and body. */
async function ask(harness: Harness, method: string, path: string, cookie = harness.cookie) {
  const response = await fetch(`${harness.url}/api/v1/system/queues/${path}`, {
    method,
    headers: { cookie },
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

/** One page of the failed items of `queue`, after `cursor` when given. */
const listFailed = (harness: Harness, queue: string, cursor?: string) =>
  ask(harness, 'GET', `${queue}/failed${cursor ? `?cursor=${cursor}` : ''}`);

/** A document straight in the database: its id, its title and its version 1's id. */
async function addVersion(harness: Harness, createdAt = '2026-10-01T00:00:00Z') {
  const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1, createdAt);
  const [row] = await harness.sql(
    'select v.id::text, d.title from document_versions v join documents d on d.id = v.document_id where d.id = $1',
    [documentId],
  );
  return { documentId, versionId: String(row?.id), title: String(row?.title) };
}

/** The job of `kind` of version `versionId` as the queue keeps it now. */
async function jobOf(harness: Harness, kind: VersionJobKind, versionId: string) {
  const queue = openVersionQueue(queueOfKind[kind], harness.queuePrefix);
  try {
    const job = await queue.getJob(`${kind}-${versionId}`);
    return job && { state: await job.getState(), tries: job.attemptsMade, of: job.opts.attempts };
  } finally {
    await queue.close();
  }
}

/** Empties both job queues of the harness. */
async function emptyQueues(harness: Harness): Promise<void> {
  for (const name of Object.values(queueOfKind)) {
    const queue = openVersionQueue(name, harness.queuePrefix);
    await queue.obliterate({ force: true });
    await queue.close();
  }
}

const entries = (harness: Harness) =>
  harness.sql(
    'select activity, subject_kind, subject_id::text, details from audit_entries order by happened_at',
  );

describe('the failed items of thumbnails and file texts', () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    await emptyQueues(harness);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('lists the failed thumbnails newest first, 50 a page, each with its document, version, reason and tries', async () => {
    const versions = [];
    for (let n = 0; n < 51; n++) {
      const version = await addVersion(harness);
      await failVersionJob(harness.queuePrefix, 'thumbnail', version.versionId, {
        reason: `Reason ${String(n)}`,
        tries: 5,
      });
      // So each fails at a moment of its own.
      await new Promise((resolve) => setTimeout(resolve, 2));
      versions.push(version);
    }
    const gaveUp = versions[50];
    await failThumbnail(harness, String(gaveUp?.documentId));

    const first = await listFailed(harness, 'thumbnails');
    expect(first.status).toBe(200);
    const items = first.body.items as Record<string, unknown>[];
    expect(items).toHaveLength(50);
    expect(first.body.total).toBe(51);
    expect(items[0]).toEqual({
      kind: 'job',
      id: `thumbnail-${String(gaveUp?.versionId)}`,
      documentId: gaveUp?.documentId,
      title: gaveUp?.title,
      version: 1,
      reason: 'Reason 50',
      tries: 5,
      failedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u) as unknown,
      gaveUp: true,
    });
    expect(items[1]).toMatchObject({ reason: 'Reason 49', gaveUp: false });

    const second = await listFailed(harness, 'thumbnails', String(first.body.nextCursor));
    expect(second).toMatchObject({
      status: 200,
      body: { items: [{ reason: 'Reason 0' }], nextCursor: null, total: 51 },
    });
  });

  it('says nothing failed in a queue with no failed jobs, and refuses a cursor it never gave out', async () => {
    expect(await listFailed(harness, 'file-texts')).toEqual({
      status: 200,
      body: { items: [], nextCursor: null, total: 0 },
    });
    expect(await listFailed(harness, 'file-texts', 'made-up')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });

  it('retries a thumbnail that gave up for good: clears its mark, gives it 5 fresh tries, and records it without an event', async () => {
    const version = await addVersion(harness);
    await failVersionJob(harness.queuePrefix, 'thumbnail', version.versionId);
    await failThumbnail(harness, version.documentId);
    await emptyAuditLog(harness.databaseUrl);

    const answer = await ask(
      harness,
      'POST',
      `thumbnails/failed/thumbnail-${version.versionId}/retry`,
    );

    expect(answer.status).toBe(204);
    expect(await jobOf(harness, 'thumbnail', version.versionId)).toEqual({
      state: 'waiting',
      tries: 0,
      of: 5,
    });
    const [row] = await harness.sql(
      'select thumbnail_failed_at from document_versions where id = $1',
      [version.versionId],
    );
    expect(row?.thumbnail_failed_at).toBeNull();
    expect(await entries(harness)).toEqual([
      {
        activity: 'version.thumbnail_retried',
        subject_kind: 'document',
        subject_id: version.documentId,
        details: { version: 1 },
      },
    ]);
    expect(await sentEvents(harness.sql)).toEqual([]);
    expect((await listFailed(harness, 'thumbnails')).body.items).toEqual([]);
  });

  it('retries reading a file text that gave up for good: drops its failed row and gives it 5 fresh tries', async () => {
    const version = await addVersion(harness);
    await failVersionJob(harness.queuePrefix, 'text', version.versionId);
    await putFailedFileText(harness.databaseUrl, version.versionId);
    await emptyAuditLog(harness.databaseUrl);

    expect((await listFailed(harness, 'file-texts')).body.items).toMatchObject([
      { id: `text-${version.versionId}`, gaveUp: true },
    ]);
    const answer = await ask(harness, 'POST', `file-texts/failed/text-${version.versionId}/retry`);

    expect(answer.status).toBe(204);
    expect(await jobOf(harness, 'text', version.versionId)).toEqual({
      state: 'waiting',
      tries: 0,
      of: 5,
    });
    expect(await readFileText(harness.databaseUrl, version.versionId)).toBeUndefined();
    expect(await entries(harness)).toEqual([
      {
        activity: 'version.text_reading_retried',
        subject_kind: 'document',
        subject_id: version.documentId,
        details: { version: 1 },
      },
    ]);
    expect(await sentEvents(harness.sql)).toEqual([]);
  });

  it('answers no_longer_failed for an item retried already, of another queue, or never failed, and records nothing', async () => {
    const version = await addVersion(harness);
    await failVersionJob(harness.queuePrefix, 'thumbnail', version.versionId, { tries: 5 });
    const item = `thumbnail-${version.versionId}`;
    expect((await ask(harness, 'POST', `thumbnails/failed/${item}/retry`)).status).toBe(204);
    await emptyAuditLog(harness.databaseUrl);

    for (const path of [
      `thumbnails/failed/${item}/retry`,
      `file-texts/failed/${item}/retry`,
      'thumbnails/failed/thumbnail-nothing/retry',
    ]) {
      expect(await ask(harness, 'POST', path)).toMatchObject({
        status: 409,
        body: { code: 'no_longer_failed' },
      });
    }
    expect(await entries(harness)).toEqual([]);
  });

  it('retries every failed job of a queue at once, and records one entry with the counts', async () => {
    const versions = [await addVersion(harness), await addVersion(harness)];
    for (const { versionId } of versions) {
      await failVersionJob(harness.queuePrefix, 'thumbnail', versionId);
    }
    await failThumbnail(harness, String(versions[0]?.documentId));
    const other = await addVersion(harness);
    await failVersionJob(harness.queuePrefix, 'text', other.versionId);
    await emptyAuditLog(harness.databaseUrl);

    expect(await ask(harness, 'POST', 'thumbnails/retry-failed')).toEqual({
      status: 200,
      body: { retried: 2, skipped: 0 },
    });
    for (const { versionId } of versions) {
      expect(await jobOf(harness, 'thumbnail', versionId)).toMatchObject({ state: 'waiting' });
    }
    expect(await jobOf(harness, 'text', other.versionId)).toMatchObject({ state: 'failed' });
    expect(
      await harness.sql(
        'select count(*)::int as marked from document_versions where thumbnail_failed_at is not null',
      ),
    ).toEqual([{ marked: 0 }]);
    expect(await entries(harness)).toEqual([
      {
        activity: 'queue.failed_retried',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        details: { queue: 'thumbnails', retried: 2, skipped: 0 },
      },
    ]);
    expect(await sentEvents(harness.sql)).toEqual([]);
    expect(await ask(harness, 'POST', 'thumbnails/retry-failed')).toEqual({
      status: 200,
      body: { retried: 0, skipped: 0 },
    });
  });

  it('answers the Admin too, refuses Members and Viewers, and knows no other queue', async () => {
    const { organizationId } = harness.owner;
    const admin = await addPerson(harness.databaseUrl, organizationId, 'admin', {
      email: 'failed-admin@example.com',
    });
    const adminCookie = await signIn(harness.url, admin);
    expect((await ask(harness, 'GET', 'thumbnails/failed', adminCookie)).status).toBe(200);
    const member = await addPerson(harness.databaseUrl, organizationId, 'member', {
      email: 'failed-member@example.com',
    });
    const memberCookie = await signIn(harness.url, member);
    for (const [method, path] of [
      ['GET', 'thumbnails/failed'],
      ['POST', 'thumbnails/failed/thumbnail-x/retry'],
      ['POST', 'thumbnails/retry-failed'],
    ] as const) {
      expect(await ask(harness, method, path, memberCookie)).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    }
    expect(await ask(harness, 'GET', 'plugins/failed')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });
});

describe('the failed items while the queue server is down', () => {
  let gate: ValkeyGate;
  let harness: Harness;

  beforeAll(async () => {
    gate = await startValkeyGate();
    gate.open();
    harness = await startUploadHarness({
      env: { REDIS_URL: gate.url },
      logger: new RecordingLogger(),
    });
  });

  afterAll(async () => {
    await harness.api.close();
    await gate.stop();
  });

  it('answers queue_server_unreachable at once, to the list and to each Retry, and records nothing', async () => {
    gate.shut();
    await emptyAuditLog(harness.databaseUrl);

    for (const [method, path] of [
      ['GET', 'thumbnails/failed'],
      ['POST', 'thumbnails/failed/thumbnail-x/retry'],
      ['POST', 'file-texts/retry-failed'],
    ] as const) {
      const startedAt = Date.now();
      expect(await ask(harness, method, path)).toMatchObject({
        status: 503,
        body: { code: 'queue_server_unreachable' },
      });
      expect(Date.now() - startedAt).toBeLessThan(3000);
    }
    expect(await entries(harness)).toEqual([]);
  });
});
