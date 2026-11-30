import { randomBytes, randomUUID } from 'node:crypto';
import { sidewaysJpg } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditRecorder, bySystem } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { HandlerGaveUp } from '../events/event-handler.js';
import { QueueOutageLog } from '../queue/queue.module.js';
import type { RunningWorker } from '../start-worker.js';
import { shortDeliveryTimings, StandInHandler } from '../testing/stand-in-handlers.js';
import { openThumbnailQueue, type ThumbnailQueue } from '../testing/thumbnail-queue.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';
import { ThumbnailJobs } from '../thumbnails/thumbnail-jobs.js';
import { AppLogger } from './app-logger.js';
import { runInRequestContext } from './request-context.js';

type Line = Record<string, unknown>;
type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Every line the api and the worker below write, as JSON, at `debug` so the started lines show. */
const lines: Line[] = [];
const logger = new AppLogger({
  app: 'worker',
  level: 'debug',
  json: true,
  write: (line) => lines.push(JSON.parse(line) as Line),
});

const uploadId = 'c0ffee00-1234-4abc-8def-0123456789ab';
const laterId = 'decade00-1234-4abc-8def-0123456789ab';

/** The lines matching `fields`, once at least `count` of them are written. */
async function linesWith(fields: Line, count = 1): Promise<Line[]> {
  const matching = () =>
    lines.filter((line) => Object.entries(fields).every(([name, value]) => line[name] === value));
  await vi.waitFor(
    () => {
      expect(matching().length).toBeGreaterThanOrEqual(count);
    },
    { timeout: 20_000, interval: 50 },
  );
  return matching();
}

/** Uploads a small text file as the harness's owner, with `requestId` as the request's id. */
async function upload(harness: Harness, requestId: string): Promise<string> {
  const { body, contentType } = multipart([filePart('notes.txt', 'Hello there', 'text/plain')]);
  const answer = await harness.post(body, {
    'content-type': contentType,
    'x-request-id': requestId,
  });
  expect(answer.status).toBe(201);
  const [version] = await harness.sql('select id from document_versions where document_id = $1', [
    answer.body.id,
  ]);
  return String(version?.id);
}

describe('the request id in background work', () => {
  let harness: Harness;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
    lines.length = 0;
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await harness.stop();
  });

  const startWorker = async (more: Partial<Parameters<typeof startTestWorker>[0]> = {}) => {
    const worker = await startTestWorker({ ...harness, logger, ...more });
    workers.push(worker);
    return worker;
  };

  it('follows an upload into its thumbnail and file-text jobs and the deliveries of the event it sent', async () => {
    await startWorker();

    const versionId = await upload(harness, uploadId);

    const [event] = await harness.sql(
      "select id, request_id from events where name = 'document.created'",
    );
    expect(event?.request_id).toBe(uploadId);
    for (const queue of ['thumbnails', 'file-texts']) {
      const [ended] = await linesWith({ queue, versionId, message: 'Job done' });
      expect(ended).toEqual(
        expect.objectContaining({
          level: 'info',
          requestId: uploadId,
          jobId: expect.any(String) as string,
          attempt: 1,
          durationMs: expect.any(Number) as number,
        }),
      );
      const [started] = await linesWith({ queue, versionId, message: 'Job started' });
      expect(started).toMatchObject({ level: 'debug', requestId: uploadId });
    }
    for (const handler of ['thumbnail', 'search-text']) {
      const [ended] = await linesWith({ eventId: event?.id, handler, message: 'Delivery done' });
      expect(ended).toEqual(
        expect.objectContaining({
          level: 'info',
          requestId: uploadId,
          attempt: 1,
          durationMs: expect.any(Number) as number,
        }),
      );
    }
  });

  it('is not in the published event', async () => {
    await startWorker({ takesNoJobs: true });

    await upload(harness, uploadId);

    const [entry] = await harness.sql("select data from events where name = 'document.created'");
    expect(JSON.stringify(entry?.data)).not.toContain(uploadId);
  });

  it('is left out of a catch-up job and of the sweep that queued it', async () => {
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());

    await startWorker();

    const [ended] = await linesWith({
      queue: 'thumbnails',
      versionId: version.versionId,
      message: 'Job done',
    });
    expect(ended).not.toHaveProperty('requestId');
    const [sweep] = await linesWith({ message: 'Thumbnail catch-up queued 1 version' });
    expect(sweep).not.toHaveProperty('requestId');
  });

  it("keeps the first request's id when an already-queued version is queued again", async () => {
    const queue: ThumbnailQueue = openThumbnailQueue(harness.queuePrefix);
    try {
      await startWorker({ takesNoJobs: true });
      const versionId = await upload(harness, uploadId);
      await linesWith({ handler: 'thumbnail', message: 'Delivery done' });

      // The thumbnail handler's way of queuing, as in a second delivery of the same event.
      const jobs = new ThumbnailJobs(queue, new QueueOutageLog());
      await jobs.reached;
      await runInRequestContext({ requestId: laterId }, () =>
        jobs.add({ id: versionId, mimeType: 'text/plain' }),
      );

      const job = await queue.getJob(`thumbnail-${versionId}`);
      expect(job?.data).toEqual({ versionId, requestId: uploadId });
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });
});

describe('the ending line of background work', () => {
  let harness: Harness;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
    lines.length = 0;
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await harness.stop();
  });

  const startWorker = async (more: Partial<Parameters<typeof startTestWorker>[0]> = {}) => {
    const worker = await startTestWorker({ ...harness, logger, ...more });
    workers.push(worker);
    return worker;
  };

  /** Renames a new document, recorded as the system in a request with id `uploadId`. */
  const rename = () =>
    runInRequestContext({ requestId: uploadId }, () =>
      harness.api.get(Database).db.transaction((tx) =>
        harness.api.get(AuditRecorder).record(tx, bySystem(harness.owner.organizationId), {
          activity: 'document.edited',
          subject: { kind: 'document', id: randomUUID(), name: 'Title 1' },
          details: { title: { from: 'Title 0', to: 'Title 1' } },
          event: { changes: { title: { from: 'Title 0', to: 'Title 1' } } },
        }),
      ),
    );

  /** The level and attempt of each ending line matching `fields`, once `count` are written. */
  const outcomes = async (fields: Line, count: number) =>
    (await linesWith(fields, count)).map((line) => {
      expect(line.durationMs).toEqual(expect.any(Number));
      return [line.level, line.attempt];
    });

  it('warns on each job try that runs again and is an error once the job gives up', async () => {
    const storage = new WatchedStorage(harness.storageFolder);
    storage.beforeDownload = () => Promise.reject(new Error('connect ECONNREFUSED'));
    // The worker's catch-up queues it as the worker starts.
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
    await startWorker({ storage, timings: { timeLimitMs: 30_000, firstRetryMs: 50 } });

    const ending = { queue: 'thumbnails', versionId: version.versionId, context: 'Thumbnails' };
    expect(await outcomes({ ...ending, level: 'error' }, 1)).toEqual([['error', 5]]);
    expect(await outcomes({ ...ending, level: 'warn' }, 4)).toEqual([
      ['warn', 1],
      ['warn', 2],
      ['warn', 3],
      ['warn', 4],
    ]);
  });

  it('is an error at once for a job that fails for good', async () => {
    const version = await addStoredVersion(harness, 'image/png', randomBytes(2048));
    await startWorker();

    expect(
      await outcomes({ queue: 'thumbnails', versionId: version.versionId, level: 'error' }, 1),
    ).toEqual([['error', 1]]);
  });

  it('warns on each delivery try that runs again and is an error once the handler gives up', async () => {
    const failing = new StandInHandler('search-text', ['document.updated'], () =>
      Promise.reject(new Error('Valkey is restarting')),
    );
    await startWorker({
      takesNoJobs: true,
      handlers: [failing],
      deliveryTimings: shortDeliveryTimings(),
    });

    await rename();

    const ending = { handler: 'search-text', requestId: uploadId };
    expect(await outcomes({ ...ending, level: 'error' }, 1)).toEqual([['error', 5]]);
    expect(await outcomes({ ...ending, level: 'warn' }, 4)).toEqual([
      ['warn', 1],
      ['warn', 2],
      ['warn', 3],
      ['warn', 4],
    ]);
  });

  it('is an error at once for a handler that gives up', async () => {
    const givingUp = new StandInHandler('search-text', ['document.updated'], () =>
      Promise.reject(new HandlerGaveUp('Not for me')),
    );
    await startWorker({
      takesNoJobs: true,
      handlers: [givingUp],
      deliveryTimings: shortDeliveryTimings(),
    });

    await rename();

    expect(
      await outcomes({ handler: 'search-text', requestId: uploadId, level: 'error' }, 1),
    ).toEqual([['error', 1]]);
  });
});
