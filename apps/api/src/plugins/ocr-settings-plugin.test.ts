import { germanLetterJpg, receiptPicture } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  roomyPluginTimings,
  shortJobTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { searchCalls } from '../testing/search.js';
import { expectTesseract } from '../testing/tesseract.js';
import { filePart } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// The built official OCR plugin's settings on the real stack (real api, worker, PostgreSQL and
// Valkey): with German ticked, the German letter is found by a German word; with Auto OCR off, a
// new upload is left unread ("Skipped", Auto OCR was off) until someone presses "Run OCR", or ticks
// it in the documents list and presses "Read with OCR" in the selection bar.

await expectTesseract();

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 100 });

describe('OCR’s settings on the real stack', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addOcr();
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      jobTimings: shortJobTimings({ firstRetryMs: 60_000, itemLimitMs: 30_000 }),
    });
    await steps.turnOn('ocr', ['documents:write']);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Saves OCR's `settings` as the Owner. */
  const save = async (settings: Record<string, unknown>) => {
    const { status } = await callPlugin(stack.url, stack.cookie, 'PATCH', 'ocr/settings', {
      settings,
    });
    expect(status).toBe(200);
  };

  /** Uploads `bytes` as JPG `name`; answers its document id. */
  const upload = async (name: string, bytes: Buffer) => {
    const answer = await stack.upload([filePart(name, bytes, 'image/jpeg')]);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  };

  /** What OCR's call `call` answers on document `documentId`, as the Owner. */
  async function runCall(call: string, documentId: string) {
    const response = await fetch(`${stack.url}/api/v1/plugin-calls/ocr/${call}`, {
      method: 'POST',
      headers: { cookie: stack.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentId }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const found = (words: string) => searchCalls(stack).find(words);

  it('finds the German letter by "Größe" with German ticked', async () => {
    await save({ languages: ['eng', 'deu'] });

    const letter = await upload('brief.jpg', await germanLetterJpg());

    await waitUntil(async () => {
      expect(await found('Größe')).toEqual([letter]);
    });
  });

  it('leaves a new upload unread with Auto OCR off, and reads it on Run OCR', async () => {
    await save({ autoOcr: false });

    const receipt = await upload('receipt.jpg', await receiptPicture('jpg'));

    await waitUntil(async () => {
      expect(await runCall('status', receipt)).toMatchObject({
        status: 200,
        body: { answer: { status: 'skipped', reason: 'auto_ocr_off', canRun: true } },
      });
    });
    expect(await found('Starbucks')).toEqual([]);

    expect(await runCall('run-ocr', receipt)).toMatchObject({
      status: 200,
      body: { answer: { status: 'waiting', asked: true } },
    });
    await waitUntil(async () => {
      expect(await found('Starbucks')).toEqual([receipt]);
    });
  });

  /** The labels of OCR's list actions in the documents list's selection bar for `cookie`'s holder. */
  async function listActionsFor(cookie: string): Promise<string[]> {
    const response = await fetch(`${stack.url}/api/v1/plugin-ui`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const { plugins } = (await response.json()) as {
      plugins: { name: string; listActions: { label: string }[] }[];
    };
    return (plugins.find((plugin) => plugin.name === 'ocr')?.listActions ?? []).map(
      ({ label }) => label,
    );
  }

  it('shows "Read with OCR" to a Member, not a Viewer, and reads just the ticked documents with Auto OCR off, logged once as the Member', async () => {
    await save({ languages: ['eng', 'deu'], autoOcr: false });
    const omar = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    const omarCookie = await signIn(stack.url, omar);
    const viewerCookie = await signIn(
      stack.url,
      await addPerson(stack.databaseUrl, stack.owner.organizationId, 'viewer', {
        email: 'vera@example.com',
      }),
    );
    expect(await listActionsFor(omarCookie)).toEqual(['Read with OCR']);
    expect(await listActionsFor(viewerCookie)).toEqual([]);
    const ticked = await upload('ticked.jpg', await germanLetterJpg());
    const left = await upload('left.jpg', await germanLetterJpg());
    await waitUntil(async () => {
      for (const id of [ticked, left]) {
        expect(await runCall('status', id)).toMatchObject({
          body: { answer: { status: 'skipped', reason: 'auto_ocr_off' } },
        });
      }
    });
    const before = new Set((await readAuditLog(stack.url, stack.cookie)).map(({ id }) => id));

    const started = await fetch(`${stack.url}/api/v1/plugin-list-actions/ocr/read-with-ocr`, {
      method: 'POST',
      headers: { cookie: omarCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentIds: [ticked] }),
    });
    expect(started.status).toBe(200);
    const { id: run } = (await started.json()) as { id: string };
    await waitUntil(async () => {
      const read = await fetch(`${stack.url}/api/v1/plugin-list-actions/ocr/runs/${run}`, {
        headers: { cookie: omarCookie },
      });
      expect(await read.json()).toMatchObject({ state: 'finished', itemCount: 1, doneCount: 1 });
    });

    expect(await runCall('status', ticked)).toMatchObject({
      body: { answer: { status: 'done', asked: true } },
    });
    expect(await runCall('status', left)).toMatchObject({
      body: { answer: { status: 'skipped', reason: 'auto_ocr_off' } },
    });
    // Beside it only OCR's own entries, as the plugin (its download and its text hand-in).
    const logged = (await readAuditLog(stack.url, stack.cookie)).filter(
      ({ id, doer }) => !before.has(id) && doer.kind !== 'plugin',
    );
    expect(logged).toEqual([
      expect.objectContaining({
        activity: 'plugin.list_action_run',
        doer: expect.objectContaining({ kind: 'person', userId: omar.userId }) as unknown,
        details: expect.objectContaining({ action: 'read-with-ocr', documents: 1, run }) as unknown,
      }),
    ]);
  });
});
