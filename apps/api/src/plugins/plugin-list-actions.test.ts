import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
  jobRunsOf,
  listingRunsOf,
} from '../testing/extension-points-plugin.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addPerson, signIn } from '../testing/users.js';

// A plugin list action (ADR 0110, ADR 0111): a person starts one of a plugin's jobs on the
// documents they selected, all or nothing. The ids are the run's job items, its input is `{}` and
// its listing step never runs; the start is one `plugin.list_action_run` entry naming the person,
// and the person can follow that run, and only the runs they started.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

const scopes = ['documents:read', 'documents:write'];

const unknownId = '01900000-0000-7000-8000-000000000000';

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

describe('starting a plugin list action', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const people = {
    member: { userId: '', cookie: '' },
    otherMember: { userId: '', cookie: '' },
    viewer: { userId: '', cookie: '' },
  };
  /** A document in a folder where the Member holds only View. */
  let viewOnly = '';

  beforeAll(async () => {
    await addExtensionPointsCheck(folder, extensionPointsCheck, { scopes });
    await addExtensionPointsCheck(folder, 'sleeper');
    await addExtensionPointsCheck(folder, 'needy', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    await addExtensionPointsCheck(folder, 'busy');
    await addExtensionPointsCheck(folder, 'stopper', { scopes });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn(extensionPointsCheck, scopes);
    await steps.turnOn('busy');
    await steps.turnOn('stopper', scopes);
    for (const [key, role, name] of [
      ['member', 'member', 'Sam Wu'],
      ['otherMember', 'member', 'Lea Park'],
      ['viewer', 'viewer', 'Vic Hale'],
    ] as const) {
      const person = await addPerson(stack.databaseUrl, stack.owner.organizationId, role, {
        name,
        email: `${key.toLowerCase()}@example.com`,
      });
      people[key] = { userId: person.userId, cookie: await signIn(stack.url, person) };
    }
    const made = await callApi(stack.url, stack.cookie, 'POST', '/api/v1/folders', {
      name: 'Read only',
      parentId: null,
    });
    const readOnly = (JSON.parse(made.text) as { id: string }).id;
    const named = await callApi(
      stack.url,
      stack.cookie,
      'PUT',
      `/api/v1/folders/${readOnly}/access/people/${people.member.userId}`,
      { level: 'view' },
    );
    expect(named.status).toBe(200);
    viewOnly = (await documents(1))[0] ?? '';
    await stack.sql('update documents set folder_id = $2 where id = $1', [viewOnly, readOnly]);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** `count` new documents at the top, each titled `title #<n>` when given; answers their ids. */
  async function documents(count: number, title?: string): Promise<string[]> {
    const ids = await addDocuments(stack.databaseUrl, stack.owner, count);
    if (title !== undefined) {
      for (const [index, id] of ids.entries())
        await stack.sql('update documents set title = $2 where id = $1', [
          id,
          `${title} #${String(index + 1)}`,
        ]);
    }
    return ids;
  }

  /** Starts list action `action` of `plugin` on `documentIds` with `cookie`. */
  async function start(
    cookie: string,
    documentIds: readonly string[],
    { plugin = extensionPointsCheck, action = 'mark-many' } = {},
  ): Promise<Answer> {
    const response = await fetch(`${stack.url}/api/v1/plugin-list-actions/${plugin}/${action}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentIds }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Reads run `runId` of `plugin` with `cookie`, as its starter's page does. */
  async function read(cookie: string, runId: string, plugin = extensionPointsCheck) {
    const response = await fetch(
      `${stack.url}/api/v1/plugin-list-actions/${plugin}/runs/${runId}`,
      {
        headers: { cookie },
      },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Run `runId` as its starter (signed in with `cookie`) reads it, once it has ended. */
  const ended = (cookie: string, runId: string, plugin = extensionPointsCheck) =>
    waitUntil(async () => {
      const { body } = await read(cookie, runId, plugin);
      expect(body.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return body;
    });

  /** A new folder at the top, straight in the database; answers its id. */
  const addFolder = async (name: string) => {
    const [row] = await stack.sql(
      'insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text',
      [stack.owner.organizationId, name, stack.owner.userId],
    );
    return String(row?.id);
  };

  /** How many runs `plugin` has. */
  const runCount = async (plugin = extensionPointsCheck) => {
    const [row] = await stack.sql(
      'select count(*)::int as runs from plugin_job_runs where plugin_name = $1',
      [plugin],
    );
    return Number(row?.runs);
  };

  /** Puts plugin `name` installed in the Owner's organization, on or off, as an install would. */
  const install = (name: string, enabled: boolean) =>
    stack.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, $2, '1.0.0', $3, $4, $4, now())
       on conflict (organization_id, name) do update set enabled = $3`,
      [stack.owner.organizationId, name, enabled, stack.owner.userId],
    );

  // First, while the organization holds fewer documents than a test run may list.
  it('still lists every document when a plugin command starts the same job', async () => {
    await documents(3);
    const response = await callPlugin(
      stack.url,
      stack.cookie,
      'POST',
      `${extensionPointsCheck}/commands/mark-everything/run`,
    );
    expect(response.status).toBe(200);
    const runId = String(response.body.id);
    const [counted] = await stack.sql(
      'select count(*)::int as documents from documents where not limited and deleted_at is null',
    );

    await waitUntil(async () => {
      const run = await callPlugin(
        stack.url,
        stack.cookie,
        'GET',
        `${extensionPointsCheck}/runs/${runId}`,
      );
      expect(run.body.state).toBe('finished');
    });
    expect(listingRunsOf(workerLog)).toContain(runId);
    const worked = jobRunsOf(workerLog).filter(({ run }) => run.id === runId);
    expect(new Set(worked.map(({ item }) => item)).size).toBe(Number(counted?.documents));
  });

  it('starts one run whose items are exactly the ids, handed one at a time with input {} and no listing step', async () => {
    const [first = '', broken = '', last = ''] = await documents(3);
    await stack.sql("update documents set title = 'Broken scan' where id = $1", [broken]);

    const started = await start(people.member.cookie, [last, first, broken]);

    expect(started).toMatchObject({
      status: 200,
      body: { job: 'mark-all', jobLabel: 'Mark them', itemCount: 3, failedDocumentIds: [] },
    });
    const runId = String(started.body.id);
    expect(await ended(people.member.cookie, runId)).toMatchObject({
      id: runId,
      state: 'finished_with_failures',
      itemCount: 3,
      doneCount: 2,
      failedCount: 1,
      failedDocumentIds: [broken],
    });
    const worked = jobRunsOf(workerLog).filter(({ run }) => run.id === runId);
    expect(worked.map(({ item }) => item)).toEqual([last, first, broken]);
    for (const each of worked) {
      expect(each.input).toEqual({});
      expect(each.run.startedBy).toMatchObject({ id: people.member.userId, name: 'Sam Wu' });
    }
    expect(listingRunsOf(workerLog)).not.toContain(runId);
  });

  it('makes a new run for each start, even on the same selection', async () => {
    const ids = await documents(2);

    const one = await start(stack.cookie, ids);
    const two = await start(stack.cookie, ids);

    expect([one.status, two.status]).toEqual([200, 200]);
    expect(one.body.id).not.toBe(two.body.id);
    await ended(stack.cookie, String(one.body.id));
    await ended(stack.cookie, String(two.body.id));
  });

  it('writes one plugin.list_action_run entry naming the person and the count; the job’s changes are the plugin’s', async () => {
    const ids = await documents(2, 'Receipt');

    const started = await start(people.member.cookie, ids);
    await ended(people.member.cookie, String(started.body.id));

    const starts = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.list_action_run');
    expect(starts[0]).toMatchObject({
      doer: { kind: 'person', userId: people.member.userId, name: 'Sam Wu' },
      subject: { kind: 'plugin', id: extensionPointsCheck, name: 'Extension points check' },
      details: {
        plugin: extensionPointsCheck,
        pluginName: 'Extension points check',
        action: 'mark-many',
        label: 'Mark',
        documents: 2,
        run: started.body.id,
      },
    });
    const changes = (await readAuditLog(stack.url, stack.cookie)).filter(({ subject }) =>
      ids.includes(subject.id),
    );
    expect(changes).toHaveLength(2);
    for (const change of changes) {
      expect(change.doer).toMatchObject({ kind: 'plugin', pluginName: extensionPointsCheck });
    }
    expect(
      (await stack.sql('select title from documents where id = any($1) order by title', [ids])).map(
        ({ title }) => title,
      ),
    ).toEqual(['Receipt #1 (marked)', 'Receipt #2 (marked)']);
  });

  it('refuses more than 1,000 ids, starting nothing', async () => {
    const [id = ''] = await documents(1);
    const before = await runCount();

    const tooMany = Array.from({ length: 1001 }, () => id);
    expect(await start(stack.cookie, tooMany)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
    expect(await runCount()).toBe(before);
  });

  it('refuses a plugin that is off, held off, needs settings or is busy with the command codes, starting nothing', async () => {
    const [id = ''] = await documents(1);
    await install('sleeper', false);
    await install('needy', true);
    await install('ghost', true);
    await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, 'count-all', 'null'::jsonb, 'event'
       from installed_plugins, generate_series(1, 1000) where name = 'busy'`,
    );

    for (const [plugin, code] of [
      ['sleeper', 'plugin_off'],
      ['ghost', 'plugin_held_off'],
      ['needy', 'plugin_needs_settings'],
      ['busy', 'plugin_too_many_runs'],
    ] as const) {
      const before = await runCount(plugin);
      expect(await start(stack.cookie, [id], { plugin })).toMatchObject({
        status: 409,
        body: { code },
      });
      expect(await runCount(plugin)).toBe(before);
    }
  });

  it('refuses a list action the plugin doesn’t have, and a role without its needs', async () => {
    const [id = ''] = await documents(1);
    const before = await runCount();

    expect(await start(stack.cookie, [id], { action: 'nothing' })).toMatchObject({
      status: 404,
      body: { code: 'plugin_list_action_not_found' },
    });
    expect(await start(people.viewer.cookie, [id])).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await runCount()).toBe(before);
  });

  it('starts an action needing documents.download for a Viewer, who holds Download', async () => {
    const ids = await documents(2);

    const started = await start(people.viewer.cookie, ids, { action: 'count-many' });

    expect(started).toMatchObject({ status: 200, body: { job: 'count-all', itemCount: 2 } });
    await ended(people.viewer.cookie, String(started.body.id));
  });

  it('answers a document the person or plugins can’t reach exactly as a missing one, starting nothing', async () => {
    const [open = ''] = await documents(1);
    const missing = await start(people.member.cookie, [open, unknownId]);
    expect(missing).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    const before = await runCount();

    const [notNamed = '', inPrivate = '', trashed = '', limited = '', inShared = ''] =
      await documents(5);
    await limitDocument(stack.url, stack.cookie, notNamed, []);
    const privateFolder = await addFolder('HR');
    await limitFolder(stack.url, stack.cookie, privateFolder, []);
    await stack.sql('update documents set folder_id = $2 where id = $1', [
      inPrivate,
      privateFolder,
    ]);
    await putInTrash(stack.databaseUrl, [trashed], stack.owner, '2026-01-01');
    // Limited to the Member, so he reaches it, but plugins see no limited document.
    await limitDocument(stack.url, stack.cookie, limited, [
      { userId: people.member.userId, level: 'edit' },
    ]);
    const sharedFolder = await addFolder('Finance');
    await limitFolder(stack.url, stack.cookie, sharedFolder, [people.member.userId]);
    await stack.sql('update documents set folder_id = $2 where id = $1', [inShared, sharedFolder]);

    for (const [cookie, odd] of [
      [people.member.cookie, viewOnly],
      [people.member.cookie, notNamed],
      [people.member.cookie, inPrivate],
      [people.member.cookie, trashed],
      [people.member.cookie, limited],
      [people.member.cookie, inShared],
      [people.member.cookie, 'not-an-id'],
      [stack.cookie, limited],
      [stack.cookie, inShared],
    ] as const) {
      expect({ odd, ...(await start(cookie, [open, odd])) }).toEqual({ odd, ...missing });
    }
    expect(await runCount()).toBe(before);
    expect(jobRunsOf(workerLog).some(({ item }) => item === open)).toBe(false);
  });

  it('stops the run when the plugin is turned off', async () => {
    const [slow = '', waiting = ''] = await documents(2, 'Slow');

    const started = await start(stack.cookie, [slow, waiting], { plugin: 'stopper' });
    const runId = String(started.body.id);
    await waitUntil(() => {
      expect(jobRunsOf(workerLog, 'stopper').some(({ run }) => run.id === runId)).toBe(true);
    });
    await steps.turnOff('stopper');

    expect(await read(stack.cookie, runId, 'stopper')).toMatchObject({
      status: 200,
      body: { state: 'stopped', itemCount: 2 },
    });
    // So no later run waits on them.
    await stack.sql("update documents set title = 'Was slow' where id = any($1)", [
      [slow, waiting],
    ]);
  });

  it('lets the starter read their own run, and answers anyone else’s as not found', async () => {
    const ids = await documents(1);
    const started = await start(people.member.cookie, ids);
    const runId = String(started.body.id);
    await ended(people.member.cookie, runId);

    expect(await read(people.member.cookie, runId)).toMatchObject({
      status: 200,
      body: { id: runId, state: 'finished', itemCount: 1, doneCount: 1, failedCount: 0 },
    });
    // Anyone else's read answers byte for byte as a run that never existed.
    const missing = await read(people.otherMember.cookie, unknownId);
    expect(missing).toMatchObject({ status: 404, body: { code: 'plugin_job_run_not_found' } });
    for (const [cookie, id] of [
      [people.otherMember.cookie, runId],
      [stack.cookie, runId],
      [people.member.cookie, 'not-a-run'],
      [people.member.cookie, unknownId],
    ] as const) {
      expect({ id, ...(await read(cookie, id)) }).toEqual({ id, ...missing });
    }
    // The Owner keeps the plugin page's run read.
    expect(
      (await callPlugin(stack.url, stack.cookie, 'GET', `${extensionPointsCheck}/runs/${runId}`))
        .status,
    ).toBe(200);
  });
});
