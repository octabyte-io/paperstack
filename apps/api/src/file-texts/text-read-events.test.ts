import { lockedPdf, solidJpg, solidPng, textFile, textPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { limitFolder } from '../testing/folder-access.js';
import { addListener, heardBy } from '../testing/listening-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { expectPoppler } from '../testing/poppler.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { filePart } from '../testing/upload-harness.js';

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

// Without Poppler this whole file fails, saying what to install; it is never skipped.
await expectPoppler();

// `version.text_read` on the real api and worker (ADR 0121): core says so the moment it saves a
// version's file text or gives up on it for good, once per version, with an entry by System, and
// only plugins that may see the document hear it.
describe('core sends version.text_read', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'reader', { events: ['version.text_read'] });
    await addListener(folder, 'writer', {
      scopes: ['documents:write'],
      events: ['version.text_read'],
    });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    await steps.turnOn('reader');
    await steps.turnOn('writer', ['documents:write']);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Uploads `file` as `name` (into `folderId`, when given); answers its document id. */
  const upload = async (name: string, file: Buffer, folderId?: string) => {
    const answer = await stack.upload(
      [filePart(name, file)],
      folderId === undefined ? '' : `?folder=${folderId}`,
    );
    if (answer.status !== 201) throw new Error(`Uploading answered ${String(answer.status)}`);
    return String(answer.body.id);
  };

  /** The ids of document `id`'s versions, by number. */
  const versionsOf = async (id: string) => {
    const rows = await stack.sql(
      'select id::text from document_versions where document_id = $1 order by version_number',
      [id],
    );
    return rows.map((row) => String(row.id));
  };

  /** The `version.text_read` events kept about document `id`: their doer and data. */
  const sentAbout = async (id: string) =>
    stack.sql(
      `select doer_kind as "doerKind", data from events
       where name = 'version.text_read' and subject_id = $1 order by happened_at`,
      [id],
    );

  /** What plugin `name` heard about document `id`: each event's name and data. */
  const heardAbout = (name: string, id: string) =>
    heardBy(workerLog, name)
      .filter(({ event }) => event.subject.id === id)
      .map(({ event }) => ({ name: event.name, data: event.data }));

  /** Waits until both listening plugins heard `count` events about document `id`. */
  const bothHeard = (id: string, count: number) =>
    waitUntil(() => {
      expect(heardAbout('reader', id)).toHaveLength(count);
      expect(heardAbout('writer', id)).toHaveLength(count);
    });

  it('says a text PDF was read, by System, in an entry the audit log shows, and plugins with documents:read or wider hear it', async () => {
    const id = await upload('invoice-1042.pdf', textPdf());
    const [versionId] = await versionsOf(id);

    await bothHeard(id, 1);

    const read = { name: 'version.text_read', data: { versionId, state: 'read' } };
    expect(heardAbout('reader', id)).toEqual([read]);
    expect(heardAbout('writer', id)).toEqual([read]);
    expect(await sentAbout(id)).toEqual([{ doerKind: 'system', data: read.data }]);
    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=version.text_read');
    expect(
      entries
        .filter(({ subject }) => subject.id === id)
        .map(({ doer, subject, details }) => ({ doer: doer.kind, subject, details })),
    ).toEqual([
      {
        doer: 'system',
        subject: { kind: 'document', id, name: 'invoice-1042' },
        details: { version: 1, state: 'read' },
      },
    ]);
  });

  it('says core gave up on a file it can never read', async () => {
    const id = await upload('Locked.pdf', lockedPdf());
    const [versionId] = await versionsOf(id);

    await bothHeard(id, 1);

    expect(heardAbout('reader', id)).toEqual([
      { name: 'version.text_read', data: { versionId, state: 'failed' } },
    ]);
    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=version.text_read');
    expect(entries.find(({ subject }) => subject.id === id)?.details).toEqual({
      version: 1,
      state: 'failed',
    });
  });

  it('is sent for a new version and for a restored one, once each', async () => {
    const id = await upload('Notes.txt', textFile('txt'));
    await bothHeard(id, 1);

    expect((await stack.addVersion(id, [filePart('Notes.txt', textPdf())])).status).toBe(201);
    await bothHeard(id, 2);
    expect((await stack.restoreVersion(id, 1)).status).toBe(201);
    await bothHeard(id, 3);

    const versions = await versionsOf(id);
    expect(heardAbout('reader', id)).toEqual(
      versions.map((versionId) => ({
        name: 'version.text_read',
        data: { versionId, state: 'read' },
      })),
    );
  });

  it('is sent for a version the catch-up picks up, and never again when the catch-up runs once more', async () => {
    const { documentId, versionId } = await addStoredVersion(stack, 'text/plain', textFile('txt'));

    stack = await stack.restartWorker({ workerLogger: workerLog });
    await bothHeard(documentId, 1);
    stack = await stack.restartWorker({ workerLogger: workerLog });

    expect(await sentAbout(documentId)).toEqual([
      { doerKind: 'system', data: { versionId, state: 'read' } },
    ]);
  });

  it('is never sent for a JPG or a PNG, whose words core does not read', async () => {
    const jpg = await upload('Receipt.jpg', await solidJpg(40, 40, 'white'));
    const png = await upload('Scan.png', await solidPng(40, 40, 'white'));
    // A text file uploaded after both, so their reading would be done by the time it is heard.
    const text = await upload('After.txt', textFile('txt'));

    await bothHeard(text, 1);

    expect(await sentAbout(jpg)).toEqual([]);
    expect(await sentAbout(png)).toEqual([]);
    expect(heardAbout('reader', jpg)).toEqual([]);
    expect(heardAbout('reader', png)).toEqual([]);
  });

  it('reaches no plugin for a document in a folder limited away from plugins, though its entry is kept', async () => {
    const hidden = await steps.makeFolder('HR');
    await limitFolder(stack.url, stack.cookie, hidden, []);
    const id = await upload('Contract.txt', textFile('txt'), hidden);
    const seen = await upload('Seen.txt', textFile('txt'));

    await bothHeard(seen, 1);

    await waitUntil(async () => {
      expect(await sentAbout(id)).toHaveLength(1);
    });
    expect(heardAbout('reader', id)).toEqual([]);
    expect(heardAbout('writer', id)).toEqual([]);
  });
});
