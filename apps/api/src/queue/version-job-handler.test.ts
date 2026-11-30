import { plainZip, textFile } from '@paperstack/config/test-files';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEXT_QUEUE } from '../file-texts/text-jobs.js';
import type { RunningWorker } from '../start-worker.js';
import { callApi } from '../testing/folder-access.js';
import { sample } from '../testing/samples.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { startTestWorker } from '../testing/test-worker.js';
import { openThumbnailQueue } from '../testing/thumbnail-queue.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';
import { openVersionQueue, type VersionQueue } from '../testing/version-queue.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

// Sara (the Owner) uploads "Invoice March", adds a newer scan and restores the first. The api only
// saves each change's event; the worker's `thumbnail` and `search-text` handlers queue the work.

const allowed = { UPLOAD_ALLOWED_TYPES: 'png,txt,zip' };

/** Sara's uploads and versions, through the api, with their version ids read back. */
function filesOf(harness: Harness) {
  return {
    async upload(name: string, file: Buffer): Promise<string> {
      const answer = await harness.upload([filePart(name, file)]);
      expect(answer.status).toBe(201);
      return String(answer.body.id);
    },
    async addVersion(id: string, name: string, file: Buffer): Promise<void> {
      const answer = await harness.addVersion(id, [filePart(name, file)]);
      expect(answer.status).toBe(201);
    },
    async restore(id: string, number: number): Promise<void> {
      expect((await harness.restoreVersion(id, number)).status).toBe(201);
    },
    async trash(id: string): Promise<void> {
      const answer = await callApi(
        harness.url,
        harness.cookie,
        'DELETE',
        `/api/v1/documents/${id}`,
      );
      expect(answer.status).toBe(204);
    },
    async deleteForGood(id: string): Promise<void> {
      const answer = await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/trash/${id}`);
      expect(answer.status).toBe(204);
    },
    /** The id of version `number` of document `id`: version ids are not part of the api. */
    async versionId(id: string, number = 1): Promise<string> {
      const [row] = await harness.sql(
        'select id::text from document_versions where document_id = $1 and version_number = $2',
        [id, number],
      );
      return String(row?.id);
    },
  };
}

const waitUntil = (check: () => unknown, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

describe('the api saves the events and queues no thumbnail or text job itself', () => {
  let harness: Harness;
  let thumbnails: VersionQueue;
  let texts: VersionQueue;

  beforeAll(async () => {
    harness = await startUploadHarness({ env: allowed });
    thumbnails = openThumbnailQueue(harness.queuePrefix);
    texts = openVersionQueue(TEXT_QUEUE, harness.queuePrefix);
  });

  afterAll(async () => {
    await Promise.all([thumbnails.close(), texts.close()]);
    await harness.stop();
  });

  it('uploading, adding a version and restoring one write their events and put no job on a queue', async () => {
    const files = filesOf(harness);
    const id = await files.upload('Invoice March.png', await sample('png'));
    await files.addVersion(id, 'Invoice March.txt', textFile('txt'));
    await files.restore(id, 1);

    const events = await harness.sql('select name from events order by id');
    expect(events.map(({ name }) => name)).toEqual([
      'document.created',
      'version.created',
      'version.created',
    ]);
    expect(await thumbnails.count()).toBe(0);
    expect(await texts.count()).toBe(0);
  });
});

describe('the thumbnail and search-text handlers', () => {
  let harness: Harness;
  let files: ReturnType<typeof filesOf>;
  let thumbnails: VersionQueue;
  let texts: VersionQueue;
  let workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness({ env: allowed });
    files = filesOf(harness);
    thumbnails = openThumbnailQueue(harness.queuePrefix);
    texts = openVersionQueue(TEXT_QUEUE, harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    await Promise.all([thumbnails.obliterate({ force: true }), texts.obliterate({ force: true })]);
  });

  afterEach(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
  });

  afterAll(async () => {
    await Promise.all([thumbnails.close(), texts.close()]);
    await harness.stop();
  });

  /** The real worker with the shipped handlers, leaving every job it queues in the queue. */
  async function startWorker(more: Partial<Parameters<typeof startTestWorker>[0]> = {}) {
    const worker = await startTestWorker({
      ...harness,
      takesNoJobs: true,
      deliveryTimings: shortDeliveryTimings(),
      ...more,
    });
    workers.push(worker);
    return worker;
  }

  /**
   * Waits until every saved event, a `document.created` among them, is finished: done (or failed)
   * for every handler that wants it.
   */
  async function delivered(): Promise<void> {
    await waitUntil(async () => {
      const [row] = await harness.sql(
        `select count(*) filter (where finished_at is null)::int as open,
           count(*) filter (where name = 'document.created')::int as created
         from events`,
      );
      expect(row?.open).toBe(0);
      expect(row?.created).toBeGreaterThan(0);
    });
  }

  /** Each handler's state on event `name`, as `<handler>: <state>`. */
  async function marksOf(name: string): Promise<string[]> {
    const rows = await harness.sql(
      `select m.handler, m.state from event_done_marks m join events e on e.id = m.event_id
       where e.name = $1 order by m.handler`,
      [name],
    );
    return rows.map(({ handler, state }) => `${String(handler)}: ${String(state)}`);
  }

  it('document.created queues thumbnail-<versionId> and text-<versionId> as fresh jobs', async () => {
    await startWorker();

    const id = await files.upload('Invoice March.txt', textFile('txt'));

    await delivered();
    expect(await marksOf('document.created')).toEqual(['search-text: done', 'thumbnail: done']);
    const versionId = await files.versionId(id);
    const thumbnail = await thumbnails.getJob(`thumbnail-${versionId}`);
    // The upload's request id goes with the job (ADR 0130).
    expect(thumbnail?.data).toEqual({ versionId, requestId: expect.any(String) as string });
    // Tried 5 times in all, with the worker's growing waits, and no priority: ahead of the catch-up.
    expect(thumbnail?.opts).toMatchObject({ attempts: 5, backoff: { type: 'thumbnail-retry' } });
    expect(thumbnail?.opts.priority).toBeUndefined();
    const text = await texts.getJob(`text-${versionId}`);
    expect(text?.data).toEqual({ versionId, requestId: expect.any(String) as string });
    expect(text?.opts).toMatchObject({ attempts: 5, backoff: { type: 'text-retry' } });
    expect(text?.opts.priority).toBeUndefined();
  });

  it('version.created queues the jobs of a new version and of the new version a restore makes', async () => {
    await startWorker();
    const id = await files.upload('Invoice March.zip', plainZip());

    await files.addVersion(id, 'Invoice March.png', await sample('png'));
    await files.addVersion(id, 'Invoice March.zip', plainZip());
    await files.restore(id, 2);

    await delivered();
    for (const number of [2, 4]) {
      const versionId = await files.versionId(id, number);
      expect((await thumbnails.getJob(`thumbnail-${versionId}`))?.data).toEqual({
        versionId,
        requestId: expect.any(String) as string,
      });
    }
    // A PNG's text is never read.
    expect(await texts.count()).toBe(0);
  });

  it('is done with nothing queued for a type that gets no thumbnail or file text', async () => {
    await startWorker();

    await files.upload('Archive.zip', plainZip());

    await delivered();
    expect(await marksOf('document.created')).toEqual(['search-text: done', 'thumbnail: done']);
    expect(await thumbnails.count()).toBe(0);
    expect(await texts.count()).toBe(0);
  });

  it('is done with nothing queued when the version is gone', async () => {
    const id = await files.upload('Invoice March.png', await sample('png'));
    await files.trash(id);
    await files.deleteForGood(id);

    await startWorker();

    await delivered();
    expect(await marksOf('document.created')).toEqual(['search-text: done', 'thumbnail: done']);
    expect(await thumbnails.count()).toBe(0);
  });

  it('still queues the jobs of a document moved to the trash right after its upload', async () => {
    const id = await files.upload('Invoice March.txt', textFile('txt'));
    await files.trash(id);

    await startWorker();

    await delivered();
    const versionId = await files.versionId(id);
    expect(await thumbnails.getJob(`thumbnail-${versionId}`)).toBeDefined();
    expect(await texts.getJob(`text-${versionId}`)).toBeDefined();
  });

  it('queues a version once, however often the event is delivered and the catch-up runs', async () => {
    await startWorker();
    const id = await files.upload('Invoice March.txt', textFile('txt'));
    await delivered();
    await Promise.all(workers.map((worker) => worker.close()));
    workers = [];
    // As if the worker had stopped before noting the event done: it is delivered again, and the
    // catch-up runs as the worker starts.
    await harness.sql(
      "update event_done_marks set state = 'waiting', tries = '[]', finished_at = null",
    );
    await harness.sql('update events set finished_at = null');

    await startWorker();

    await delivered();
    const versionId = await files.versionId(id);
    expect(await thumbnails.getJobs()).toHaveLength(1);
    expect(await texts.getJobs()).toHaveLength(1);
    // The event's job stays as it was, ahead of the catch-up's.
    expect((await thumbnails.getJob(`thumbnail-${versionId}`))?.opts.priority).toBeUndefined();
  });

  it("puts an upload's jobs ahead of the catch-up's", async () => {
    const older = await files.upload('Invoice February.png', await sample('png'));
    // The older upload's event was handled before the worker existed: only the catch-up finds it.
    await harness.sql('delete from events');
    await startWorker();
    const olderVersion = await files.versionId(older);
    await waitUntil(async () => {
      expect(await thumbnails.getJobState(`thumbnail-${olderVersion}`)).toBe('prioritized');
    });

    const fresh = await files.upload('Invoice March.png', await sample('png'));

    await delivered();
    const freshJob = `thumbnail-${await files.versionId(fresh)}`;
    expect(await thumbnails.getJobState(freshJob)).toBe('waiting');
    expect((await thumbnails.getJob(`thumbnail-${olderVersion}`))?.opts.priority).toBe(10);
  });

  describe('while the queue server is down', () => {
    let gate: ValkeyGate;

    beforeEach(async () => {
      gate = await startValkeyGate();
    });

    afterEach(async () => {
      await Promise.all(workers.map((worker) => worker.close()));
      workers = [];
      await gate.stop();
    });

    it('counts a failed try and queues the jobs once it is back', async () => {
      await startWorker({
        env: { REDIS_URL: gate.url },
        deliveryTimings: shortDeliveryTimings({ firstRetryMs: 1000 }),
      });

      const id = await files.upload('Invoice March.txt', textFile('txt'));

      await waitUntil(async () => {
        expect(await marksOf('document.created')).toEqual([
          'search-text: trying_again',
          'thumbnail: trying_again',
        ]);
      });
      gate.open();
      await delivered();
      expect(await marksOf('document.created')).toEqual(['search-text: done', 'thumbnail: done']);
      const versionId = await files.versionId(id);
      expect(await thumbnails.getJob(`thumbnail-${versionId}`)).toBeDefined();
      expect(await texts.getJob(`text-${versionId}`)).toBeDefined();
    });
  });
});
