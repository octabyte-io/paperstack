import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, shortPluginTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// A plugin's handler held to its time limit and run up to four at once, seen from outside: the real
// api and worker (with short plugin timings: a 2-second limit, a fifth of a second's grace), and a
// test-only plugin whose handler for `document.updated` does what the new title says.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 20_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const limitSeconds = String(shortPluginTimings().callLimitMs / 1000);

/**
 * Logs `Start` (its process, the document, the title, how many calls run with it, and whether one
 * on the same document was running) and `End` lines. A title starting "Waits" waits until its
 * signal fires, "Ignores" never finishes, any other takes half a second.
 */
const timedCode = `const running = new Set();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export default {
  events: {
    'document.updated': async (event, ctx) => {
      const document = event.subject.id;
      const title = event.data.changes.title?.to ?? '';
      const sameDocument = running.has(document);
      running.add(document);
      ctx.log.info('Start ' + JSON.stringify({ pid: process.pid, document, title, running: running.size, sameDocument }));
      try {
        if (title.startsWith('Waits')) {
          await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve));
          ctx.log.info('Signal fired');
          throw new Error('Stopped at the signal');
        }
        if (title.startsWith('Ignores')) await new Promise(() => undefined);
        await pause(500);
      } finally {
        running.delete(document);
      }
    },
  },
};
`;

interface Start {
  pid: number;
  document: string;
  title: string;
  running: number;
  sameDocument: boolean;
}

describe('a plugin handler’s time limit and lines', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  /** Every call the plugin started, oldest first. */
  const starts = (): Start[] =>
    workerLog
      .from('plugin:timed')
      .filter(({ message }) => message.startsWith('Start '))
      .map(({ message }) => JSON.parse(message.slice('Start '.length)) as Start);

  /** The plugin's call on the document `documentId` with title `title`, once it started. */
  const startOf = (documentId: string, title: string) =>
    waitUntil(() => {
      const found = starts().find((one) => one.document === documentId && one.title === title);
      if (!found) throw new Error(`No call for ${title} yet`);
      return found;
    });

  beforeAll(async () => {
    await folder.add('timed', {
      manifest: testManifest('timed', { scopes: ['documents:read'], events: ['document.updated'] }),
      code: timedCode,
    });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      // A failed try waits a minute before the next, so each one here is tried once. Delivery's
      // own try limit is shorter than the plugin's: a plugin's handler keeps its own limit and
      // grace, so its line stays taken until its call has really ended.
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 60_000, tryLimitMs: 1000 }),
    });
    await steps.turnOn('timed');
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('fires the signal at the limit and counts the try as failed, keeping a process that stopped on time', async () => {
    const documentId = await steps.upload('Patient.txt');
    await steps.edit(documentId, { title: 'Waits for its signal' });

    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:timed')).toMatchObject({
        state: 'trying_again',
        lastError: `It took longer than ${limitSeconds} seconds.`,
      });
    });
    expect(workerLog.from('plugin:timed')).toContainEqual({
      level: 'log',
      message: 'Signal fired',
    });

    const first = await startOf(documentId, 'Waits for its signal');
    const next = await steps.upload('Next.txt');
    await steps.edit(next, { title: 'Quick' });
    expect((await startOf(next, 'Quick')).pid).toBe(first.pid);
  });

  it('stops the process of a handler that ignores its signal past the grace, and the next event starts a new one', async () => {
    const documentId = await steps.upload('Stubborn.txt');
    await steps.edit(documentId, { title: 'Ignores its signal' });

    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:timed')).toMatchObject({
        state: 'trying_again',
        lastError: `It took longer than ${limitSeconds} seconds and didn’t stop at its signal, so its process was stopped.`,
      });
    });
    const stubborn = await startOf(documentId, 'Ignores its signal');

    const next = await steps.upload('After the stop.txt');
    await steps.edit(next, { title: 'Handled anew' });
    expect((await startOf(next, 'Handled anew')).pid).not.toBe(stubborn.pid);
    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', next, 'plugin:timed')).toMatchObject({
        state: 'done',
      });
    });
  });

  it('runs at most 4 calls at once, each on a different document, with one document’s events in order', async () => {
    const documents: string[] = [];
    for (let n = 1; n <= 6; n += 1) documents.push(await steps.upload(`Busy ${String(n)}.txt`));
    const titles = (documentId: string) =>
      [1, 2, 3].map((step) => `Step ${String(step)} of ${documentId}`);
    const callsBefore = starts().length;
    for (const step of [0, 1, 2]) {
      await Promise.all(
        documents.map((documentId) => steps.edit(documentId, { title: titles(documentId)[step] })),
      );
    }

    await waitUntil(async () => {
      for (const documentId of documents) {
        const line = await steps.lineOf('document.edited', documentId, 'plugin:timed');
        expect(line).toMatchObject({ state: 'done' });
      }
    });
    const calls = starts().slice(callsBefore);
    expect(calls).toHaveLength(18);
    expect(Math.max(...calls.map(({ running }) => running))).toBe(4);
    expect(calls.filter(({ sameDocument }) => sameDocument)).toEqual([]);
    for (const documentId of documents) {
      expect(
        calls.filter(({ document }) => document === documentId).map(({ title }) => title),
      ).toEqual(titles(documentId));
    }
  });
});
