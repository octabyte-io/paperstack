import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addOtherOrganization } from '../testing/documents.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addSettingsReporter, reportsOf } from '../testing/settings-check-plugin.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { PluginTokens } from './plugin-tokens.js';

// Turning off a needed plugin seen from outside (ADR 0112, ADR 0077 amended): the real api and
// worker. AI needs OCR and Summaries needs AI. Turning OCR off first warns, naming both and changing
// nothing; once confirmed, OCR goes off and both are held off at once, then come back by themselves
// when OCR is turned on again. Lonely is needed by no running plugin (Hermit needs it, but is off),
// so it turns off in one step. Other Co has the same plugins on and is never touched.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

describe('turning off a plugin that running plugins need', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };
  let aiToken: string;
  let summariesToken: string;
  let otherAiToken: string;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addSettingsReporter(folder, 'ocr', { displayName: 'OCR', version: '1.2.0' });
    await addSettingsReporter(folder, 'smart', {
      displayName: 'AI',
      scopes: ['documents:read'],
      events: ['document.created'],
      requires: { ocr: '>=1.2.0' },
      jobs: [{ key: 'check', label: 'Check' }],
    });
    await addSettingsReporter(folder, 'summaries', {
      scopes: ['documents:read'],
      events: ['document.created'],
      requires: { smart: '*' },
    });
    await addSettingsReporter(folder, 'lonely', {});
    await addSettingsReporter(folder, 'hermit', { requires: { lonely: '*' } });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    other = await addOtherOrganization(stack.databaseUrl);

    await steps.turnOn('ocr', []);
    await steps.turnOn('smart');
    await steps.turnOn('summaries');
    await steps.turnOn('lonely', []);
    expect((await steps.post('hermit/install')).status).toBe(200);
    aiToken = await addPluginToken(stack, { name: 'smart' });
    summariesToken = await addPluginToken(stack, { name: 'summaries' });

    // Other Co has OCR, AI and Summaries on too.
    for (const [name, version] of [
      ['ocr', '1.2.0'],
      ['smart', '1.0.0'],
      ['summaries', '1.0.0'],
    ] as const) {
      await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by, enabled,
                                        switched_by, switched_at, approved_scopes)
         values ($1, $2, $3, $4, true, $4, now(), '{documents:read}')`,
        [other.organizationId, name, version, other.userId],
      );
    }
    otherAiToken = await stack.api.get(PluginTokens).make(other.organizationId, 'smart');
  });

  afterAll(async () => {
    await stack.stop();
  });

  const heardBy = (name: string) =>
    reportsOf(workerLog, name)
      .map(({ run }) => run)
      .filter((run) => run.startsWith('event '))
      .map((run) => run.slice('event '.length));

  const hooksOf = (name: string) =>
    reportsOf(workerLog, name)
      .map(({ run }) => run)
      .filter((run) => run.startsWith('on'));

  const documentsStatus = async (token: string) =>
    (await fetch(`${stack.url}/api/v1/documents`, { headers: bearer(token) })).status;

  /** What Acme Docs' plugin list says of plugin `name`. */
  const listed = async (name: string) => {
    const response = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins } = (await response.json()) as { plugins: { name: string }[] };
    return plugins.find((plugin) => plugin.name === name);
  };

  /**
   * Every plugin entry and event in both organizations, oldest first. Entries
   * about documents (such as the worker's `version.text_read`) land whenever the
   * worker gets to them, so they are left out.
   */
  const written = async () => ({
    entries: await stack.sql(
      `select activity, subject_id, doer_kind, doer_user_id, details, organization_id
       from audit_entries where activity like 'plugin.%' order by happened_at, id`,
    ),
    events: await stack.sql(
      `select name, subject_id, doer_kind, doer_user_id, data, organization_id
       from events where name like 'plugin.%' order by happened_at, id`,
    ),
  });

  /** What was written after `before` (see {@link written}). */
  const writtenSince = async (before: Awaited<ReturnType<typeof written>>) => {
    const now = await written();
    return {
      entries: now.entries.slice(before.entries.length),
      events: now.events.slice(before.events.length),
    };
  };

  /** Starts a run of AI's job `check` as an event handler would, queued at once. */
  const startCheckRun = async () => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, 'check', '{}', 'event' from installed_plugins
       where name = 'smart' and organization_id = $1
       returning id`,
      [stack.owner.organizationId],
    );
    const runId = String(row?.id);
    expect(await stack.api.get(PluginJobQueues, { strict: false }).add('smart', runId)).toBe(true);
    return runId;
  };

  const stateOf = async (runId: string) =>
    (await stack.sql('select state from plugin_job_runs where id = $1', [runId]))[0]?.state;

  const checksRun = () => reportsOf(workerLog, 'smart').filter(({ run }) => run === 'job check');

  const dependents = [
    { name: 'smart', displayName: 'AI' },
    { name: 'summaries', displayName: 'Summaries' },
  ];

  let whileHeldOff: string;
  let waitingRun: string;
  let beforeTurnOff: Awaited<ReturnType<typeof written>>;

  it('warns first, naming every running dependent down the chain, and changes nothing', async () => {
    const before = await written();

    const answer = await steps.post('ocr/disable');

    expect(answer).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_is_needed',
        detail: 'Turning OCR off also holds off AI and Summaries, which need it.',
        dependents,
      },
    });
    expect(await listed('ocr')).toMatchObject({ state: 'enabled' });
    expect(await writtenSince(before)).toEqual({ entries: [], events: [] });
    expect(hooksOf('ocr')).toEqual(['onInstall', 'onEnable']);
    expect(await documentsStatus(aiToken)).toBe(200);
    expect(await documentsStatus(summariesToken)).toBe(200);
  });

  it('warns the same when sent with holdOffDependents false', async () => {
    const answer = await steps.post('ocr/disable', { holdOffDependents: false });

    expect(answer).toMatchObject({ status: 409, body: { code: 'plugin_is_needed' } });
    expect(await listed('ocr')).toMatchObject({ state: 'enabled' });
  });

  it('turns it off once confirmed, and holds off every dependent at once, in Acme Docs only', async () => {
    beforeTurnOff = await written();

    const answer = await steps.post('ocr/disable', { holdOffDependents: true });

    expect(answer.status).toBe(200);
    expect(await listed('ocr')).toMatchObject({ state: 'installed' });
    // Their own switches stay on: they are held off "Needs OCR", down the chain.
    expect(await listed('smart')).toMatchObject({
      state: 'enabled',
      unmetNeeds: [{ name: 'ocr', problem: 'off' }],
    });
    expect(await listed('summaries')).toMatchObject({
      state: 'enabled',
      unmetNeeds: [{ name: 'smart', problem: 'held_off' }],
    });
    expect(await documentsStatus(aiToken)).toBe(401);
    expect(await documentsStatus(summariesToken)).toBe(401);
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });

  it('runs only the turned-off plugin’s clean-up step, no hook of a dependent', () => {
    expect(hooksOf('ocr')).toEqual(['onInstall', 'onEnable', 'onDisable']);
    expect(hooksOf('smart')).toEqual(['onInstall', 'onEnable']);
    expect(hooksOf('summaries')).toEqual(['onInstall', 'onEnable']);
  });

  it('writes one plugin.disabled entry and event by the person, listing the dependents it held off (by fixed name only in the event)', async () => {
    const { entries, events } = await writtenSince(beforeTurnOff);
    const by = {
      doer_kind: 'person',
      doer_user_id: stack.owner.userId,
      organization_id: stack.owner.organizationId,
    };

    expect(entries).toEqual([
      {
        activity: 'plugin.disabled',
        subject_id: 'ocr',
        details: { version: '1.2.0', cleanUpFailed: false, heldOffDependents: dependents },
        ...by,
      },
    ]);
    expect(events).toEqual([
      {
        name: 'plugin.disabled',
        subject_id: 'ocr',
        data: { heldOffDependents: ['smart', 'summaries'] },
        ...by,
      },
    ]);
  });

  it('drops their events and leaves their job items waiting while held off', async () => {
    whileHeldOff = await steps.upload('While held off.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:smart')).toMatchObject({
        state: 'dropped',
      });
      expect(
        await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:summaries'),
      ).toMatchObject({ state: 'dropped' });
    });
    waitingRun = await startCheckRun();
    await waitUntil(async () => {
      const queued = await stack.api.get(PluginJobQueues, { strict: false }).queuedRuns('smart');
      expect(queued.has(waitingRun)).toBe(false);
    });

    expect(await stateOf(waitingRun)).toBe('waiting');
    expect(checksRun()).toHaveLength(0);
    expect(heardBy('smart')).not.toContain(whileHeldOff);
    expect(heardBy('summaries')).not.toContain(whileHeldOff);
  });

  it('brings the dependents back by themselves once it is on again, writing only its own entry', async () => {
    const before = await written();

    await steps.turnOn('ocr', []);

    await waitUntil(async () => {
      expect(await stateOf(waitingRun)).toBe('finished');
    });
    expect(checksRun()).toHaveLength(1);
    const backAgain = await steps.upload('Back again.txt');
    await waitUntil(() => {
      expect(heardBy('smart')).toContain(backAgain);
      expect(heardBy('summaries')).toContain(backAgain);
    });
    expect(heardBy('smart')).not.toContain(whileHeldOff);
    expect(await listed('smart')).toMatchObject({ state: 'enabled', unmetNeeds: [] });
    expect(await listed('summaries')).toMatchObject({ state: 'enabled', unmetNeeds: [] });
    expect(hooksOf('smart')).toEqual(['onInstall', 'onEnable']);
    expect(hooksOf('summaries')).toEqual(['onInstall', 'onEnable']);
    const { entries, events } = await writtenSince(before);
    expect(entries.filter(({ activity }) => String(activity).startsWith('plugin.'))).toEqual([
      expect.objectContaining({ activity: 'plugin.enabled', subject_id: 'ocr' }),
    ]);
    expect(events).toEqual([
      expect.objectContaining({ name: 'plugin.enabled', subject_id: 'ocr' }),
    ]);
  });

  it('turns off a plugin no running plugin needs in one step, with no warning', async () => {
    const before = await written();

    const answer = await steps.post('lonely/disable');

    expect(answer.status).toBe(200);
    expect(await listed('lonely')).toMatchObject({ state: 'installed' });
    const { entries, events } = await writtenSince(before);
    expect(entries).toEqual([
      expect.objectContaining({
        activity: 'plugin.disabled',
        subject_id: 'lonely',
        details: { version: '1.0.0', cleanUpFailed: false },
      }),
    ]);
    expect(events).toEqual([
      expect.objectContaining({ name: 'plugin.disabled', data: { heldOffDependents: [] } }),
    ]);
  });

  it('takes holdOffDependents when no dependent is running, harmlessly', async () => {
    await steps.turnOn('lonely', []);

    const answer = await steps.post('lonely/disable', { holdOffDependents: true });

    expect(answer.status).toBe(200);
    expect(await listed('lonely')).toMatchObject({ state: 'installed' });
  });

  it('never touched Other Co’s plugins', async () => {
    const switches = await stack.sql(
      `select name, enabled from installed_plugins where organization_id = $1 order by name`,
      [other.organizationId],
    );

    expect(switches).toEqual([
      { name: 'ocr', enabled: true },
      { name: 'smart', enabled: true },
      { name: 'summaries', enabled: true },
    ]);
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });
});
