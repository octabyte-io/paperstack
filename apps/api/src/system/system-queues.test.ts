import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { THUMBNAIL_QUEUE } from '../thumbnails/thumbnail-jobs.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addDocuments } from '../testing/documents.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addEventLines, addJobRun, installPlugin, listQueues } from '../testing/system-work.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { testRedisUrl } from '../testing/valkey.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';

// Settings → System's queue api (ADR 0140): PaperStack's own background work counted from the
// queue server and the database, and each plugin's job runs, for the Owner and Admins in a browser.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const jobs = [{ key: 'sweep', label: 'Sweep' }];

/**
 * Puts jobs in the thumbnail queue under the api's keys: three new ones, one resting before a try
 * and one catch-up job waiting behind them, one running, and two failed for good: version
 * `versionId`'s, and one of a version deleted for good since.
 */
async function fillThumbnails(prefix: string, versionId: string): Promise<Worker> {
  const connection = { url: testRedisUrl() };
  const queue = new Queue(THUMBNAIL_QUEUE, { connection, prefix });
  const gone = `thumbnail-${randomUUID()}`;
  for (const id of ['job-1', `thumbnail-${versionId}`, gone, 'job-3'])
    await queue.add('thumbnail', {}, { jobId: id });
  await queue.add('thumbnail', {}, { jobId: 'job-4', delay: 60_000 });
  await queue.add('thumbnail', {}, { jobId: 'job-5', priority: 10 });
  await queue.close();
  const worker = new Worker(THUMBNAIL_QUEUE, null, { connection, prefix, autorun: false });
  await worker.getNextJob('test');
  for (let failed = 0; failed < 2; failed++) {
    const failing = await worker.getNextJob('test');
    await failing.moveToFailed(new Error('Could not read the page'), 'test');
  }
  return worker;
}

describe('GET /api/v1/system/queues', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;
  let worker: Worker;

  beforeAll(async () => {
    await folder.add('chores', { manifest: testManifest('chores', { jobs }) });
    await folder.add('lantern', { manifest: testManifest('lantern', { jobs }) });
    await folder.add('relic', { manifest: testManifest('relic', { jobs, paperstack: '>=99' }) });
    await folder.add('plain', { manifest: testManifest('plain') });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const [version] = await harness.sql(
      'select id::text from document_versions where document_id = $1',
      [documentId],
    );
    worker = await fillThumbnails(harness.queuePrefix, String(version?.id));
  });

  afterAll(async () => {
    await worker.close();
    await harness.api.close();
  });

  it('counts each core queue (failed jobs only of versions still there) and each installed plugin with jobs, with Off and Held off, and that metrics are off', async () => {
    const chores = await installPlugin(harness, 'chores', true);
    const lantern = await installPlugin(harness, 'lantern', false);
    const relic = await installPlugin(harness, 'relic', true);
    await installPlugin(harness, 'plain', true);
    for (const state of ['waiting', 'waiting', 'running', 'finished_with_failures', 'finished'])
      await addJobRun(harness, chores, 'chores', state);
    await addJobRun(harness, lantern, 'lantern', 'finished_with_failures');
    await addJobRun(harness, relic, 'relic', 'waiting');
    await addEventLines(harness, { thumbnail: 'waiting', search: 'failed' });
    await addEventLines(harness, { thumbnail: 'trying_again', 'plugin:chores': 'done' });

    expect(await listQueues(harness, { cookie: harness.cookie })).toEqual({
      status: 200,
      body: {
        queues: [
          { queue: 'thumbnails', reachable: true, waiting: 3, running: 1, failed: 1 },
          { queue: 'file-texts', reachable: true, waiting: 0, running: 0, failed: 0 },
          { queue: 'event-deliveries', reachable: true, waiting: 2, running: null, failed: 1 },
        ],
        plugins: [
          {
            name: 'chores',
            displayName: 'Chores',
            waiting: 2,
            running: 1,
            endedWithFailures: 1,
            standing: 'on',
          },
          {
            name: 'lantern',
            displayName: 'Lantern',
            waiting: 0,
            running: 0,
            endedWithFailures: 1,
            standing: 'off',
          },
          {
            name: 'relic',
            displayName: 'Relic',
            waiting: 1,
            running: 0,
            endedWithFailures: 0,
            standing: 'held_off',
          },
        ],
        errorReports: { on: false, host: null },
        metrics: { on: false, port: null },
      },
    });
  });

  it('answers the Admin too, but refuses Members and Viewers (not_allowed)', async () => {
    const { organizationId } = harness.owner;
    const admin = await addPerson(harness.databaseUrl, organizationId, 'admin', {
      email: 'admin@example.com',
    });
    expect((await listQueues(harness, { cookie: await signIn(harness.url, admin) })).status).toBe(
      200,
    );
    for (const role of ['member', 'viewer'] as const) {
      const person = await addPerson(harness.databaseUrl, organizationId, role, {
        email: `${role}@example.com`,
      });
      expect(
        await listQueues(harness, { cookie: await signIn(harness.url, person) }),
      ).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    }
  });

  it('refuses any access token, even the Owner’s with every scope (not_for_access_tokens)', async () => {
    const { token } = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);

    expect(await listQueues(harness, bearer(token))).toMatchObject({
      status: 403,
      body: { code: 'not_for_access_tokens' },
    });
  });
});

describe('GET /api/v1/system/queues while the queue server is down', () => {
  let gate: ValkeyGate;
  let harness: Harness;

  beforeAll(async () => {
    gate = await startValkeyGate();
    gate.open();
    harness = await startUploadHarness({
      env: { REDIS_URL: gate.url },
      logger: new RecordingLogger(),
    });
    await addEventLines(harness, { thumbnail: 'failed' });
  });

  afterAll(async () => {
    await harness.api.close();
    await gate.stop();
  });

  it('says the job queues can’t be reached, at once, while event deliveries and plugins still count', async () => {
    gate.shut();

    const startedAt = Date.now();
    const answer = await listQueues(harness, { cookie: harness.cookie });

    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(answer).toEqual({
      status: 200,
      body: {
        queues: [
          { queue: 'thumbnails', reachable: false, waiting: null, running: null, failed: null },
          { queue: 'file-texts', reachable: false, waiting: null, running: null, failed: null },
          { queue: 'event-deliveries', reachable: true, waiting: 0, running: null, failed: 1 },
        ],
        plugins: [],
        errorReports: { on: false, host: null },
        metrics: { on: false, port: null },
      },
    });
  });
});
