import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { readAuditLog } from '../testing/audit.js';
import { addChores } from '../testing/job-plugins.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// A job run's details panel (ADR 0075): read one run with its first 100 failed items, download
// all of them as CSV, and "Try the failed ones again". The Owner and Admins only, never a token; a
// retry only of a run that ended with failed items, while the plugin is on. A refused retry writes
// nothing.

describe('a job run’s details, its failed items and trying them again', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let adminCookie: string;

  beforeAll(async () => {
    await addChores(folder);
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
    await install(true);
    const admin = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    adminCookie = await signIn(harness.url, admin);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Saves Chores installed in the owner's organization, on or off. */
  const install = (enabled: boolean) =>
    harness.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, 'chores', '1.0.0', $2, $3, $3, now())
       on conflict (organization_id, name) do update set enabled = $2`,
      [harness.owner.organizationId, enabled, harness.owner.userId],
    );

  /**
   * Saves a run of Chores' `sort` job in `state` with input `{ items: […] }`, its `failed` items
   * failed (each with an error) and one other item done, and answers its id.
   */
  const savedRun = async (state: string, failed: string[]) => {
    const live = state === 'waiting' || state === 'running';
    const [row] = await harness.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how,
                                    state, item_count, done_count, failed_count, ended_at, stopped_why)
       select organization_id, id, name, 'sort', $2::jsonb, 'event', $3::text, $4::int + 1, 1, $4::int,
              case when $5::boolean then null else now() end,
              case when $3::text = 'stopped' then 'plugin_off' end
       from installed_plugins where organization_id = $1 and name = 'chores'
       returning id::text`,
      [
        harness.owner.organizationId,
        JSON.stringify({ items: ['fine', ...failed] }),
        state,
        failed.length,
        live,
      ],
    );
    const id = String(row?.id);
    await harness.sql(
      `insert into plugin_job_items (run_id, item, position, state, error)
       select $1::uuid, item, position::int, 'failed', 'Could not sort ' || item
       from unnest($2::text[]) with ordinality as listed(item, position)`,
      [id, failed],
    );
    return id;
  };

  const call = async (method: string, path: string, headers: Record<string, string>) => {
    const response = await fetch(`${harness.url}/api/v1/plugins/chores/${path}`, {
      method,
      headers,
    });
    const text = await response.text();
    const json = response.headers.get('content-type')?.includes('json');
    return {
      status: response.status,
      headers: response.headers,
      text,
      body: (json ? JSON.parse(text) : {}) as Record<string, unknown>,
    };
  };

  const retries = () =>
    readAuditLog(harness.url, harness.cookie, 'activity=plugin.failed_items_retried');

  const items = (count: number) =>
    Array.from({ length: count }, (_, index) => `item-${String(index + 1)}`);

  it('reads a run with its first 100 failed items, in order, for the Owner and an Admin', async () => {
    const runId = await savedRun('finished_with_failures', items(150));

    for (const cookie of [harness.cookie, adminCookie]) {
      const { status, body } = await call('GET', `runs/${runId}`, { cookie });
      expect(status).toBe(200);
      expect(body).toMatchObject({
        id: runId,
        job: 'sort',
        state: 'finished_with_failures',
        startedHow: 'event',
        retryOf: null,
        itemCount: 151,
        failedCount: 150,
      });
      const failed = body.failedItems as { item: string; error: string }[];
      expect(failed).toHaveLength(100);
      expect(failed[0]).toEqual({ item: 'item-1', error: 'Could not sort item-1' });
      expect(failed[99]).toEqual({ item: 'item-100', error: 'Could not sort item-100' });
    }
  });

  it('downloads every failed item as CSV, a spreadsheet formula kept as text', async () => {
    const runId = await savedRun('stopped', [...items(1200), '=SUM(A1)', 'say "hi", twice']);

    const { status, headers, text } = await call('GET', `runs/${runId}/failed-items/download`, {
      cookie: adminCookie,
    });
    expect(status).toBe(200);
    expect(headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(headers.get('content-disposition')).toBe(
      `attachment; filename="chores-failed-items-${runId}.csv"`,
    );
    const lines = text.split('\r\n');
    expect(lines).toHaveLength(1 + 1202 + 1);
    expect(lines[0]).toBe('item,error');
    expect(lines[1]).toBe('"item-1","Could not sort item-1"');
    expect(lines[1200]).toBe('"item-1200","Could not sort item-1200"');
    expect(lines[1201]).toBe('"\'=SUM(A1)","Could not sort =SUM(A1)"');
    expect(lines[1202]).toBe('"say ""hi"", twice","Could not sort say ""hi"", twice"');
    expect(lines[1203]).toBe('');
  });

  it('answers 404 for a run it doesn’t have, or a malformed id', async () => {
    for (const runId of ['not-an-id', '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91']) {
      for (const [method, path] of [
        ['GET', `runs/${runId}`],
        ['GET', `runs/${runId}/failed-items/download`],
        ['POST', `runs/${runId}/retry`],
      ] as const) {
        expect(await call(method, path, { cookie: harness.cookie })).toMatchObject({
          status: 404,
          body: { code: 'plugin_job_run_not_found' },
        });
      }
    }
  });

  it('lets the Owner and an Admin try the failed ones again, each written as one entry', async () => {
    const before = (await retries()).length;

    for (const [cookie, person] of [
      [harness.cookie, { id: harness.owner.userId, name: 'Ann Lee' }],
      [adminCookie, { id: expect.any(String) as unknown, name: 'Omar Ali' }],
    ] as const) {
      const oldId = await savedRun('finished_with_failures', ['b', 'a']);
      const { status, body } = await call('POST', `runs/${oldId}/retry`, { cookie });
      expect(status).toBe(200);
      expect(body).toMatchObject({
        job: 'sort',
        state: 'waiting',
        startedHow: 'retry',
        retryOf: oldId,
        command: null,
        startedBy: person,
        itemCount: 2,
        doneCount: 0,
        failedCount: 0,
      });
      const newId = String(body.id);
      expect(
        await harness.sql(
          'select item, position, state, error from plugin_job_items where run_id = $1 order by position',
          [newId],
        ),
      ).toEqual([
        { item: 'b', position: 0, state: 'waiting', error: null },
        { item: 'a', position: 1, state: 'waiting', error: null },
      ]);
      expect(await harness.sql('select input from plugin_job_runs where id = $1', [newId])).toEqual(
        [{ input: { items: ['fine', 'b', 'a'] } }],
      );
      expect((await call('GET', `runs/${oldId}`, { cookie })).body).toMatchObject({
        state: 'finished_with_failures',
        failedCount: 2,
        failedItems: [
          { item: 'b', error: 'Could not sort b' },
          { item: 'a', error: 'Could not sort a' },
        ],
      });
      const [entry] = await retries();
      expect(entry).toMatchObject({
        activity: 'plugin.failed_items_retried',
        doer: { kind: 'person', userId: person.id },
        subject: { kind: 'plugin', id: 'chores', name: 'Chores' },
        details: { job: 'sort', label: 'Sort', run: oldId, items: 2 },
      });
    }
    expect(await retries()).toHaveLength(before + 2);
  });

  it('refuses a retry while the plugin is off, of a live run, of one with no failed items, or twice at once, writing nothing', async () => {
    const cookie = { cookie: harness.cookie };
    const ended = await savedRun('finished_with_failures', ['x']);
    const before = await retries();

    await install(false);
    expect(await call('POST', `runs/${ended}/retry`, cookie)).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_off',
        detail: 'Chores is off. Turn it on to try failed items again.',
      },
    });
    await install(true);
    for (const state of ['waiting', 'running']) {
      const live = await savedRun(state, ['x']);
      expect(await call('POST', `runs/${live}/retry`, cookie)).toMatchObject({
        status: 409,
        body: {
          code: 'plugin_job_run_live',
          detail: 'This run of Sort is still running. Try its failed items again once it ends.',
        },
      });
    }
    const clean = await savedRun('finished', []);
    expect(await call('POST', `runs/${clean}/retry`, cookie)).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_job_run_no_failures',
        detail: 'This run of Sort has no failed items to try again.',
      },
    });
    expect(before).toEqual(await retries());

    expect((await call('POST', `runs/${ended}/retry`, cookie)).status).toBe(200);
    expect(await call('POST', `runs/${ended}/retry`, cookie)).toMatchObject({
      status: 409,
      body: { code: 'plugin_job_run_retrying' },
    });
    expect(await retries()).toHaveLength(before.length + 1);
  });

  it('refuses a retry of a run whose job this version no longer lists, writing nothing', async () => {
    const gone = await savedRun('finished_with_failures', ['x']);
    await harness.sql(`update plugin_job_runs set job = 'shelve' where id = $1`, [gone]);
    const before = await retries();

    expect(await call('POST', `runs/${gone}/retry`, { cookie: harness.cookie })).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_job_not_in_version',
        detail:
          'This version of Chores has no job shelve, so its failed items can’t be tried again.',
      },
    });
    expect(await retries()).toEqual(before);
    expect(
      await harness.sql('select count(*)::int as runs from plugin_job_runs where retry_of = $1', [
        gone,
      ]),
    ).toEqual([{ runs: 0 }]);
  });

  it('refuses Members, Viewers, access tokens and plugin tokens the details, the CSV and a retry, writing nothing', async () => {
    const runId = await savedRun('finished_with_failures', ['x']);
    const before = await retries();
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
      for (const [method, path] of [
        ['GET', `runs/${runId}`],
        ['GET', `runs/${runId}/failed-items/download`],
        ['POST', `runs/${runId}/retry`],
      ] as const) {
        expect(await call(method, path, headers)).toMatchObject({ status: 403, body: { code } });
      }
    }
    expect(await retries()).toEqual(before);
    expect(
      await harness.sql('select count(*)::int as runs from plugin_job_runs where retry_of = $1', [
        runId,
      ]),
    ).toEqual([{ runs: 0 }]);
  });
});
