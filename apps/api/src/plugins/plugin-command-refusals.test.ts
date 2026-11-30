import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { readAuditLog } from '../testing/audit.js';
import { addChores } from '../testing/job-plugins.js';
import { callPlugin } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// Who may run a plugin's commands, stop its job runs and read them, and when a click is refused
// (ADR 0075): the Owner and Admins only, never a token; no command while the plugin is off or held
// off, no Stop for a run that ended. A refused click writes nothing.

describe('who may run a plugin command, and when', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await addChores(folder);
    await folder.add('too-new', {
      manifest: testManifest('too-new', {
        paperstack: '>=99',
        jobs: [{ key: 'sync', label: 'Sync' }],
        commands: [{ key: 'sync', label: 'Sync', description: 'Syncs.', job: 'sync' }],
      }),
    });
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Saves plugin `name` installed in the owner's organization, on or off, as an install would. */
  const install = (name: string, enabled: boolean) =>
    harness.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, $2, '1.0.0', $3, $4, $4, now())
       on conflict (organization_id, name) do update set enabled = $3`,
      [harness.owner.organizationId, name, enabled, harness.owner.userId],
    );

  const run = (path: string, headers: Record<string, string>) =>
    fetch(`${harness.url}/api/v1/plugins/${path}`, { method: 'POST', headers }).then(
      async (response) => ({
        status: response.status,
        body: (await response.json()) as Record<string, unknown>,
      }),
    );

  const commandRuns = () =>
    readAuditLog(harness.url, harness.cookie, 'activity=plugin.command_run');

  it('lets an Admin run a command, as the Owner may', async () => {
    await install('chores', true);
    const admin = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    const cookie = await signIn(harness.url, admin);

    expect(await run('chores/commands/tidy-slowly/run', { cookie })).toMatchObject({
      status: 200,
      body: { command: 'tidy-slowly', startedBy: { id: admin.userId, name: 'Omar Ali' } },
    });
    expect(await callPlugin(harness.url, cookie, 'GET', 'chores/runs')).toMatchObject({
      status: 200,
      body: { commandRuns: [{ command: 'tidy-slowly', state: 'waiting' }] },
    });
  });

  it('refuses Members and Viewers', async () => {
    for (const [role, email] of [
      ['member', 'mo@example.com'],
      ['viewer', 'vi@example.com'],
    ] as const) {
      const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
        email,
      });
      const cookie = await signIn(harness.url, person);
      expect(await run('chores/commands/tidy-up/run', { cookie })).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
      expect(await callPlugin(harness.url, cookie, 'GET', 'chores/runs')).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    }
  });

  it('refuses access tokens and plugin tokens, even holding every scope', async () => {
    const accessToken = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);
    const pluginToken = await addPluginToken(harness, { name: 'chores' });

    for (const [headers, code] of [
      [bearer(accessToken.token), 'not_for_access_tokens'],
      [bearer(pluginToken), 'not_for_plugins'],
    ] as const) {
      expect(await run('chores/commands/tidy-up/run', headers)).toMatchObject({
        status: 403,
        body: { code },
      });
      const listed = await fetch(`${harness.url}/api/v1/plugins/chores/runs`, { headers });
      expect(listed.status).toBe(403);
    }
  });

  it('refuses a click while the plugin is off, or held off, writing nothing', async () => {
    const before = await commandRuns();
    await install('chores', false);
    await install('too-new', true);
    await install('ghost', true);
    const cookie = { cookie: harness.cookie };

    expect(await run('chores/commands/tidy-up/run', cookie)).toMatchObject({
      status: 409,
      body: { code: 'plugin_off', detail: 'Chores is off. Turn it on to use its commands.' },
    });
    expect(await run('too-new/commands/sync/run', cookie)).toMatchObject({
      status: 409,
      body: { code: 'plugin_doesnt_fit' },
    });
    expect(await run('ghost/commands/sync/run', cookie)).toMatchObject({
      status: 409,
      body: { code: 'plugin_held_off' },
    });
    expect(await commandRuns()).toEqual(before);
  });

  /** Saves a run of Chores' `tidy` job in `state`, as the worker would leave it, and answers its id. */
  const savedRun = async (state: string) => {
    const [row] = await harness.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how, state, ended_at, stopped_why)
       select organization_id, id, name, 'tidy', 'null'::jsonb, 'event', $2::text,
              case when $2::text in ('waiting', 'running') then null else now() end,
              case when $2::text = 'stopped' then 'plugin_off' end
       from installed_plugins where organization_id = $1 and name = 'chores'
       returning id::text`,
      [harness.owner.organizationId, state],
    );
    return String(row?.id);
  };

  const runsStopped = () =>
    readAuditLog(harness.url, harness.cookie, 'activity=plugin.run_stopped');

  it('lets the Owner and an Admin stop a live run, each written as one entry', async () => {
    await install('chores', true);
    const admin = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Eva Ruiz',
      email: 'eva@example.com',
    });
    const adminCookie = await signIn(harness.url, admin);
    const before = (await runsStopped()).length;

    for (const [cookie, person] of [
      [harness.cookie, { id: harness.owner.userId, name: 'Ann Lee' }],
      [adminCookie, { id: admin.userId, name: 'Eva Ruiz' }],
    ] as const) {
      const runId = await savedRun('running');
      expect(await run(`chores/runs/${runId}/stop`, { cookie })).toMatchObject({
        status: 200,
        body: { id: runId, state: 'stopped', stoppedWhy: 'person', stoppedBy: person },
      });
      const [entry] = await runsStopped();
      expect(entry).toMatchObject({
        activity: 'plugin.run_stopped',
        doer: { kind: 'person', userId: person.id },
        subject: { kind: 'plugin', id: 'chores', name: 'Chores' },
        details: { job: 'tidy', label: 'Tidy', run: runId },
      });
    }
    expect(await runsStopped()).toHaveLength(before + 2);
  });

  it('refuses Members, Viewers, access tokens and plugin tokens a Stop, writing nothing', async () => {
    await install('chores', true);
    const runId = await savedRun('waiting');
    const before = await runsStopped();
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: 'mia@example.com',
    });
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: 'vic@example.com',
    });
    const accessToken = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);
    const pluginToken = await addPluginToken(harness, { name: 'chores' });

    for (const [headers, code] of [
      [{ cookie: await signIn(harness.url, member) }, 'not_allowed'],
      [{ cookie: await signIn(harness.url, viewer) }, 'not_allowed'],
      [bearer(accessToken.token), 'not_for_access_tokens'],
      [bearer(pluginToken), 'not_for_plugins'],
    ] as const) {
      expect(await run(`chores/runs/${runId}/stop`, headers)).toMatchObject({
        status: 403,
        body: { code },
      });
    }
    expect(await runsStopped()).toEqual(before);
    expect(await harness.sql('select state from plugin_job_runs where id = $1', [runId])).toEqual([
      { state: 'waiting' },
    ]);
  });

  it('refuses to stop a run that ended, or one it has not, writing nothing', async () => {
    await install('chores', true);
    const before = await runsStopped();
    const cookie = { cookie: harness.cookie };

    for (const state of ['finished', 'finished_with_failures', 'failed', 'stopped']) {
      const runId = await savedRun(state);
      expect(await run(`chores/runs/${runId}/stop`, cookie)).toMatchObject({
        status: 409,
        body: { code: 'plugin_job_run_ended', detail: 'This run of Tidy has ended already.' },
      });
    }
    for (const runId of ['not-an-id', '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91']) {
      expect(await run(`chores/runs/${runId}/stop`, cookie)).toMatchObject({
        status: 404,
        body: { code: 'plugin_job_run_not_found' },
      });
    }
    expect(await runsStopped()).toEqual(before);
  });
});
