import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { limitDocument, limitFolder } from '../testing/folder-access.js';
import { addListener, heardBy } from '../testing/listening-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { approveScopes, addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// Events reaching a plugin's handler, seen from outside: the real api and worker, test-only
// listening plugins in their own processes logging each event they are handed, and the audit
// entry's event panel showing each plugin's line.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

describe('events reaching a plugin', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'listener');
    await addListener(folder, 'second');
    await addListener(folder, 'needy');
    await addListener(folder, 'flaky', { answer: 'throws' });
    await addListener(folder, 'quitter', { answer: 'gives_up' });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** The ids of the documents plugin `name` heard events about, oldest first. */
  const heardAbout = (name: string) =>
    heardBy(workerLog, name).map(({ event }) => event.subject.id);

  it('hears only events saved while it is on, and turning it on never replays earlier ones', async () => {
    const beforeOn = await steps.upload('Before.txt');
    await steps.panelOf('document.uploaded', beforeOn);
    await steps.turnOn('listener');

    const whileOn = await steps.upload('While on.txt');
    await waitUntil(() => {
      expect(heardAbout('listener')).toContain(whileOn);
    });
    expect(heardAbout('listener')).not.toContain(beforeOn);
    // The plugin logs while handling; its line is marked done only once its answer is back.
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileOn, 'plugin:listener')).toMatchObject({
        state: 'done',
        displayName: 'Listener',
      });
    });

    await steps.turnOff('listener');
    const whileOff = await steps.upload('While off.txt');
    await steps.panelOf('document.uploaded', whileOff);
    await steps.turnOn('listener');
    const onAgain = await steps.upload('On again.txt');

    await waitUntil(() => {
      expect(heardAbout('listener')).toContain(onAgain);
    });
    expect(heardAbout('listener')).not.toContain(whileOff);
    expect(await steps.lineOf('document.uploaded', whileOff, 'plugin:listener')).toBeUndefined();
    await steps.turnOff('listener');
  });

  it('is handed the event exactly as published, in its saved version, with the shared context and ctx.api', async () => {
    await steps.turnOn('listener');
    const documentId = await steps.upload('Exact.txt');

    await waitUntil(() => {
      expect(heardAbout('listener')).toContain(documentId);
    });
    const heard = heardBy(workerLog, 'listener').find(
      ({ event }) => event.subject.id === documentId,
    );
    const panel = await steps.panelOf('document.uploaded', documentId);
    const published = {
      id: panel.id,
      name: panel.name,
      version: panel.version,
      happenedAt: panel.happenedAt,
      organizationId: panel.organizationId,
      doer: panel.doer,
      subject: panel.subject,
      auditEntryId: panel.auditEntryId,
      data: panel.data,
    };
    expect(heard?.event).toStrictEqual(published);
    expect(heard?.event).toMatchObject({
      name: 'document.created',
      version: 1,
      happenedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as unknown,
      doer: { kind: 'person', userId: stack.owner.userId, pluginName: null },
    });
    expect(heard?.ctx).toEqual({
      plugin: { name: 'listener', version: '1.0.0' },
      organization: { id: stack.owner.organizationId },
      keys: ['api', 'db', 'jobs', 'log', 'organization', 'plugin', 'settings', 'signal'],
      signal: { isAbortSignal: true, aborted: false },
    });
    await steps.turnOff('listener');
  });

  it('never hears an event about something hidden from plugins, while it hears it moved out into the open', async () => {
    await steps.turnOn('listener');
    const payroll = await steps.makeFolder('Payroll');
    await limitFolder(stack.url, stack.cookie, payroll, []);
    const inPayroll = await steps.upload('Salaries.txt', payroll);
    const open = await steps.upload('Open.txt');
    const ownRule = await steps.upload('Own rule.txt');
    await limitDocument(stack.url, stack.cookie, ownRule, []);
    await steps.edit(ownRule, { title: 'Own rule renamed' });
    await steps.edit(open, { folderId: payroll });
    await steps.edit(inPayroll, { folderId: null });

    await waitUntil(async () => {
      expect(await steps.lineOf('document.moved', inPayroll, 'plugin:listener')).toMatchObject({
        state: 'done',
      });
    });
    expect(await steps.lineOf('document.uploaded', inPayroll, 'plugin:listener')).toBeUndefined();
    expect(await steps.lineOf('document.edited', ownRule, 'plugin:listener')).toBeUndefined();
    expect(await steps.lineOf('document.moved', open, 'plugin:listener')).toBeUndefined();
    const heard = heardBy(workerLog, 'listener').map(
      ({ event }) => `${event.name} ${event.subject.id}`,
    );
    expect(heard).toContain(`document.moved ${inPayroll}`);
    expect(heard).not.toContain(`document.created ${inPayroll}`);
    expect(heard).not.toContain(`document.updated ${ownRule}`);
    expect(heard).not.toContain(`document.moved ${open}`);
    await steps.turnOff('listener');
  });

  it('never hears an event its approved scopes don’t cover, even when its manifest lists it', async () => {
    await steps.turnOn('needy');
    // As when a new version asks for a scope not approved yet.
    await approveScopes(stack.databaseUrl, stack.owner.organizationId, 'needy', []);
    await steps.turnOn('second');
    const documentId = await steps.upload('Uncovered.txt');

    await waitUntil(() => {
      expect(heardAbout('second')).toContain(documentId);
    });
    expect(heardAbout('needy')).not.toContain(documentId);
    expect(await steps.lineOf('document.uploaded', documentId, 'plugin:needy')).toBeUndefined();
    await steps.turnOff('needy');
    await steps.turnOff('second');
  });

  it('never hears an event it caused itself, while another plugin does', async () => {
    await steps.turnOn('listener');
    await steps.turnOn('second');
    const documentId = await steps.upload('Caused.txt');
    const { organizationId } = stack.owner;
    await approveScopes(stack.databaseUrl, organizationId, 'listener', ['documents:write']);
    const token = await addPluginToken(stack, { name: 'listener' });

    await steps.edit(documentId, { title: 'Renamed by the plugin' }, bearer(token));

    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:second')).toMatchObject({
        state: 'done',
      });
    });
    expect(await steps.lineOf('document.edited', documentId, 'plugin:listener')).toBeUndefined();
    const heard = (name: string) =>
      heardBy(workerLog, name)
        .filter(({ event }) => event.subject.id === documentId)
        .map(({ event }) => event.name);
    expect(heard('listener')).toEqual(['document.created']);
    expect(heard('second')).toEqual(['document.created', 'document.updated']);
    await steps.turnOff('listener');
    await steps.turnOff('second');
  });

  it('tries a throwing handler 5 times with doubling waits, then sets the event aside for that plugin only', async () => {
    await steps.turnOn('flaky');
    await steps.turnOn('second');
    const documentId = await steps.upload('Flaky.txt');

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:flaky')).toMatchObject({
        state: 'failed',
      });
    });
    const panel = await steps.panelOf('document.uploaded', documentId);
    const line = panel.handlers.find(({ name }) => name === 'plugin:flaky');
    expect(line).toMatchObject({
      displayName: 'Flaky',
      gaveUp: false,
      lastError: 'The tag service is busy',
    });
    expect(line?.tries.map(({ error }) => error)).toEqual(Array(5).fill('The tag service is busy'));
    const tries = line?.tries ?? [];
    tries.slice(1).forEach(({ at }, n) => {
      expect(Date.parse(at) - Date.parse(tries[n]?.at ?? '')).toBeGreaterThanOrEqual(50 * 2 ** n);
    });
    expect(panel.handlers.find(({ name }) => name === 'plugin:second')).toMatchObject({
      state: 'done',
    });
    expect(heardAbout('flaky').filter((id) => id === documentId)).toHaveLength(5);
    await steps.turnOff('flaky');
    await steps.turnOff('second');
  });

  it('fails the event at once when the handler gives up, with its reason in the worker log and the event panel', async () => {
    await steps.turnOn('quitter');
    const documentId = await steps.upload('Quit.txt');

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:quitter')).toMatchObject({
        state: 'failed',
      });
    });
    const line = await steps.lineOf('document.uploaded', documentId, 'plugin:quitter');
    expect(line).toMatchObject({
      displayName: 'Quitter',
      gaveUp: true,
      lastError: 'This plugin lacks the scope it needs',
      nextTryAt: null,
    });
    expect(line?.tries).toHaveLength(1);
    expect(workerLog.at('error')).toContainEqual(
      expect.stringMatching(
        /^The handler plugin:quitter gave up on event \S+ \(document\.created\): This plugin lacks the scope it needs$/,
      ),
    );
    await steps.turnOff('quitter');
  });
});

describe('turning a plugin off while events wait for it', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'stuck', { answer: 'throws' });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      // A failed try waits a minute before the next, so the line stays trying again.
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 60_000 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('drops its marks still trying again or waiting behind them, and they read dropped', async () => {
    await steps.turnOn('stuck');
    const documentId = await steps.upload('Stuck.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:stuck')).toMatchObject({
        state: 'trying_again',
      });
    });
    await steps.edit(documentId, { title: 'Stuck renamed' });
    await waitUntil(async () => {
      expect(await steps.lineOf('document.edited', documentId, 'plugin:stuck')).toMatchObject({
        state: 'waiting',
      });
    });

    await steps.turnOff('stuck');

    expect(await steps.lineOf('document.uploaded', documentId, 'plugin:stuck')).toMatchObject({
      state: 'dropped',
      nextTryAt: null,
    });
    expect(await steps.lineOf('document.edited', documentId, 'plugin:stuck')).toMatchObject({
      state: 'dropped',
    });
    expect((await steps.panelOf('document.edited', documentId)).finishedAt).not.toBeNull();
  });

  it('treats a plugin removed from the plugins folder as a removed handler at the next start', async () => {
    await steps.turnOn('stuck');
    const documentId = await steps.upload('Removed.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:stuck')).toMatchObject({
        state: 'trying_again',
      });
    });

    await folder.remove('stuck');
    stack = await stack.restart({ workerLogger: workerLog });

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:stuck')).toMatchObject({
        state: 'dropped',
      });
    });
    expect(workerLog.at('warn')).toContainEqual(
      expect.stringMatching(/handlers no longer in the worker: plugin:stuck$/),
    );
  });
});
