import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addListener, heardBy } from '../testing/listening-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { twoVersionsSent } from '../testing/two-versions-sent.js';
import { paperstackVersion } from '../version.js';

// Events reaching plugins when one event name is sent in two versions side by side (see the ADR on
// each plugin naming the version it wants): the real api and worker sending `document.updated` in
// a made-up version 1 next to the api's own as version 2, and test-only listening plugins, each
// naming the version it hears in its manifest, logging what they are handed.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 30_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const title = { from: 'Invoice March', to: 'Invoice April' };

describe('a plugin hearing the version its manifest names', () => {
  const folder = TestPluginsFolder.make();
  let workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'older', { events: ['document.updated@1'] });
    await addListener(folder, 'newer', { events: ['document.updated@2'] });
    await addListener(folder, 'bare', { events: ['document.updated'] });
    // Fails each try until it is updated to hear version 2.
    await addListener(folder, 'switcher', { events: ['document.updated@1'], answer: 'throws' });
    await addListener(folder, 'unsent', { events: ['document.updated@3'] });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      sentEvents: twoVersionsSent(),
      // Long enough between tries to update a plugin while its event waits; the backstop finds a
      // try that comes due after a restart.
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 4000, backstopMs: 500 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** What plugin `name` was handed about document `documentId`. */
  const heardAbout = (name: string, documentId: string) =>
    heardBy(workerLog, name)
      .map(({ event }) => event)
      .filter((event) => event.subject.id === documentId);

  it('saves the change once, holding both versions under one id', async () => {
    const documentId = await steps.upload('Invoice March.txt');
    await steps.edit(documentId, { title: 'Invoice April' });

    const panel = await steps.panelOf('document.edited', documentId);
    expect(panel).toMatchObject({
      name: 'document.updated',
      version: 2,
      data: { changes: { title } },
    });
    expect(
      await stack.sql('select version, older_versions from events where id = $1', [panel.id]),
    ).toEqual([{ version: 2, older_versions: { 1: { fields: ['title'] } } }]);
  });

  it('hands each plugin the change once, in the version it names, all with the same event id; a bare name hears the newest on 0.x, the oldest still sent from 1.0', async () => {
    for (const name of ['older', 'newer', 'bare']) await steps.turnOn(name);
    const documentId = await steps.upload('Invoice March.txt');
    await steps.edit(documentId, { title: 'Invoice April' });

    await waitUntil(() => {
      for (const name of ['older', 'newer', 'bare']) {
        expect(heardAbout(name, documentId).map(({ name: event }) => event)).toContain(
          'document.updated',
        );
      }
    });
    const updated = (name: string) =>
      heardAbout(name, documentId).filter((event) => event.name === 'document.updated');
    const panel = await steps.panelOf('document.edited', documentId);
    expect(updated('older')).toEqual([
      expect.objectContaining({ id: panel.id, version: 1, data: { fields: ['title'] } }),
    ]);
    expect(updated('newer')).toEqual([
      expect.objectContaining({ id: panel.id, version: 2, data: { changes: { title } } }),
    ]);
    // This PaperStack's own version decides what a bare name hears (the ADR on each plugin naming
    // the version it wants): the newest on 0.x, the version sent at 1.0 from then on.
    expect(updated('bare')).toEqual(
      paperstackVersion.startsWith('0.') ? updated('newer') : updated('older'),
    );
    for (const name of ['older', 'newer', 'bare']) {
      expect(await steps.lineOf('document.edited', documentId, `plugin:${name}`)).toMatchObject({
        state: 'done',
      });
      await steps.turnOff(name);
    }
  });

  it('refuses a manifest naming a version that is not sent', async () => {
    const listed = (await (
      await fetch(`${stack.url}/api/v1/plugins`, { headers: { cookie: stack.cookie } })
    ).json()) as { unreadable: { folder: string; problems: string[] }[] };

    expect(listed.unreadable).toEqual([
      {
        folder: 'unsent',
        problems: [
          '"events" names "document.updated@3", but version 3 of document.updated isn’t sent; it sends 1, 2',
        ],
      },
    ]);
  });

  it('hands an event still waiting when the plugin is updated to name another version in the new version', async () => {
    await steps.turnOn('switcher');
    const documentId = await steps.upload('Invoice March.txt');
    await steps.edit(documentId, { title: 'Invoice April' });
    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:switcher')).toMatchObject({
        state: 'trying_again',
      });
    });

    await addListener(folder, 'switcher', { events: ['document.updated@2'], version: '1.1.0' });
    workerLog = new RecordingLogger();
    stack = await stack.restart({ workerLogger: workerLog });

    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:switcher')).toMatchObject({
        state: 'done',
      });
    });
    expect(
      heardAbout('switcher', documentId).filter((event) => event.name === 'document.updated'),
    ).toEqual([expect.objectContaining({ version: 2, data: { changes: { title } } })]);
  });
});
