import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter, callRunsOf } from '../testing/call-plugins.js';
import { readAuditLog } from '../testing/audit.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { limitDocument, limitFolder } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  pluginCallAnswer,
  type PluginStack,
  postPluginCall,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addPerson, signIn } from '../testing/users.js';

// Plugin calls (ADR 0086): a signed-in person asks the api to run one of a plugin's calls on a
// document; the api checks the plugin, the call, the person's role and their reach to the document
// (and the plugin's), and only then asks the worker, whose plugin process runs the call and answers.

const unknownId = '01900000-0000-7000-8000-000000000000';

describe('running a plugin call', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewer: Awaited<ReturnType<typeof addPerson>>;
  let viewerCookie: string;

  beforeAll(async () => {
    await addGreeter(folder);
    await addGreeter(folder, 'sleeper');
    await addGreeter(folder, 'needy', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    await addGreeter(folder, 'too-new', { paperstack: '>=99' });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn('greeter', ['documents:read']);
    member = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    memberCookie = await signIn(stack.url, member);
    viewer = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'viewer', {
      name: 'Vera Lin',
      email: 'vera@example.com',
    });
    viewerCookie = await signIn(stack.url, viewer);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Runs `call` of plugin `plugin` on `documentId` with `input`, as `cookie`: status and body text. */
  const run = (cookie: string, plugin: string, call: string, body: Record<string, unknown>) =>
    postPluginCall(stack.url, { cookie }, plugin, call, body);

  /** Runs `call` as {@link run} does: status and body read as JSON. */
  const answerOf = (cookie: string, plugin: string, call: string, body: Record<string, unknown>) =>
    pluginCallAnswer(stack.url, { cookie }, plugin, call, body);

  /** One new document at the top, as the Owner added it; answers its id. */
  const addDocument = async () => {
    const [id = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);
    return id;
  };

  /** A new folder at the top, straight in the database; answers its id. */
  const addFolder = async (name: string) => {
    const [row] = await stack.sql(
      'insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text',
      [stack.owner.organizationId, name, stack.owner.userId],
    );
    return String(row?.id);
  };

  /** Saves plugin `name` installed in the Owner's organization, on or off, as an install would. */
  const install = (name: string, enabled: boolean) =>
    stack.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, installed_by, switched_by, switched_at)
       values ($1, $2, '1.0.0', $3, $4, $4, now())
       on conflict (organization_id, name) do update set enabled = $3`,
      [stack.owner.organizationId, name, enabled, stack.owner.userId],
    );

  it('lets a Member run a read call and answers what the plugin answered, its code handed the facts and a handler’s context', async () => {
    const documentId = await addDocument();

    expect(
      await answerOf(memberCookie, 'greeter', 'greet', { documentId, input: { loud: true } }),
    ).toEqual({
      status: 200,
      body: {
        answer: {
          greeting: 'Hello, Omar Ali',
          call: 'greet',
          documentId,
          input: { loud: true },
        },
      },
    });
    const [ran] = callRunsOf(workerLog).filter((each) => each.facts.documentId === documentId);
    expect(ran).toEqual({
      call: 'greet',
      facts: {
        where: 'document',
        documentId,
        input: { loud: true },
        person: { id: member.userId, name: 'Omar Ali', role: 'member' },
      },
      keys: ['api', 'db', 'jobs', 'log', 'organization', 'plugin', 'settings', 'signal'],
      signal: { isAbortSignal: true, aborted: false },
      pid: expect.any(Number) as unknown,
    });
  });

  it('hands the call null when no input is sent', async () => {
    const documentId = await addDocument();

    expect(await answerOf(viewerCookie, 'greeter', 'greet', { documentId })).toMatchObject({
      status: 200,
      body: { answer: { input: null, greeting: 'Hello, Vera Lin' } },
    });
  });

  it('writes one plugin.call_run entry naming the person for a change call, and none for a read call', async () => {
    const documentId = await addDocument();
    await stack.sql('update documents set title = $2 where id = $1', [documentId, 'Invoice.pdf']);
    const callRuns = () => readAuditLog(stack.url, stack.cookie, 'activity=plugin.call_run');
    const before = await callRuns();

    expect(await answerOf(memberCookie, 'greeter', 'greet', { documentId })).toMatchObject({
      status: 200,
    });
    expect(await callRuns()).toEqual(before);

    expect(await answerOf(memberCookie, 'greeter', 'stamp', { documentId })).toMatchObject({
      status: 200,
    });
    const added = (await callRuns()).filter(({ id }) => !before.some((old) => old.id === id));
    expect(added).toEqual([
      expect.objectContaining({
        activity: 'plugin.call_run',
        doer: expect.objectContaining({
          kind: 'person',
          userId: member.userId,
          name: 'Omar Ali',
        }) as unknown,
        subject: { kind: 'document', id: documentId, name: 'Invoice.pdf' },
        details: { plugin: 'greeter', pluginName: 'Greeter', call: 'stamp', label: 'Stamp' },
      }),
    ]);
  });

  it('refuses a role lacking the call’s action with 403 not_allowed, its code never started', async () => {
    const documentId = await addDocument();
    const before = callRunsOf(workerLog).length;

    for (const [cookie, call] of [
      [viewerCookie, 'stamp'],
      [memberCookie, 'inspect'],
    ] as const) {
      expect(await answerOf(cookie, 'greeter', call, { documentId })).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    }
    expect(callRunsOf(workerLog)).toHaveLength(before);
  });

  it('answers a call the manifest doesn’t list with 404 plugin_call_not_found', async () => {
    const documentId = await addDocument();

    expect(await answerOf(memberCookie, 'greeter', 'shout', { documentId })).toMatchObject({
      status: 404,
      body: { code: 'plugin_call_not_found' },
    });
  });

  it('answers a document the person or the plugin can’t reach exactly as a missing one, no code run', async () => {
    const missing = await run(memberCookie, 'greeter', 'greet', { documentId: unknownId });
    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.text)).toMatchObject({ code: 'document_not_found' });
    const before = callRunsOf(workerLog).length;

    const notNamed = await addDocument();
    await limitDocument(stack.url, stack.cookie, notNamed, []);
    const privateFolder = await addFolder('HR');
    await limitFolder(stack.url, stack.cookie, privateFolder, []);
    const inPrivate = await addDocument();
    await stack.sql('update documents set folder_id = $2 where id = $1', [
      inPrivate,
      privateFolder,
    ]);
    const trashed = await addDocument();
    await putInTrash(stack.databaseUrl, [trashed], stack.owner, '2026-01-01');
    const limitedForMember = await addDocument();
    await limitDocument(stack.url, stack.cookie, limitedForMember, [
      { userId: member.userId, level: 'delete' },
    ]);
    const sharedFolder = await addFolder('Finance');
    await limitFolder(stack.url, stack.cookie, sharedFolder, [member.userId]);
    const inShared = await addDocument();
    await stack.sql('update documents set folder_id = $2 where id = $1', [inShared, sharedFolder]);

    for (const documentId of [
      'not-an-id',
      notNamed,
      inPrivate,
      trashed,
      limitedForMember,
      inShared,
    ]) {
      expect({
        documentId,
        ...(await run(memberCookie, 'greeter', 'greet', { documentId })),
      }).toEqual({ documentId, ...missing });
    }
    expect(callRunsOf(workerLog)).toHaveLength(before);
  });

  it('answers a change call on a document the person may only view as a missing one', async () => {
    const documentId = await addDocument();
    await stack.sql("update organizations set default_level = 'view'");
    const before = callRunsOf(workerLog).length;

    expect(await answerOf(memberCookie, 'greeter', 'stamp', { documentId })).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    expect(await answerOf(memberCookie, 'greeter', 'greet', { documentId })).toMatchObject({
      status: 200,
    });
    expect(callRunsOf(workerLog)).toHaveLength(before + 1);
    await stack.sql("update organizations set default_level = 'delete'");
  });

  it('refuses a plugin that is off, held off or waiting for settings with the plugin command codes, no code run', async () => {
    const documentId = await addDocument();
    await install('sleeper', false);
    await install('needy', true);
    await install('too-new', true);
    await install('ghost', true);

    for (const [plugin, code] of [
      ['sleeper', 'plugin_off'],
      ['needy', 'plugin_needs_settings'],
      ['too-new', 'plugin_doesnt_fit'],
      ['ghost', 'plugin_held_off'],
    ] as const) {
      expect(await answerOf(memberCookie, plugin, 'greet', { documentId })).toMatchObject({
        status: 409,
        body: { code },
      });
    }
    for (const plugin of ['sleeper', 'needy', 'too-new'])
      expect(callRunsOf(workerLog, plugin)).toEqual([]);
  });

  it('answers a call that throws with 502 plugin_call_failed, and one that gives up with the plugin’s message', async () => {
    const documentId = await addDocument();

    expect(
      await answerOf(memberCookie, 'greeter', 'greet', { documentId, input: { does: 'throws' } }),
    ).toMatchObject({
      status: 502,
      body: { code: 'plugin_call_failed', detail: 'Greet of Greeter failed.' },
    });
    expect(
      await answerOf(memberCookie, 'greeter', 'greet', { documentId, input: { does: 'gives-up' } }),
    ).toMatchObject({
      status: 502,
      body: { code: 'plugin_call_failed', detail: 'This document has no text to greet yet' },
    });
  });

  it('refuses an input over 64 KB before any code runs', async () => {
    const documentId = await addDocument();
    const before = callRunsOf(workerLog).length;

    expect(
      await answerOf(memberCookie, 'greeter', 'greet', {
        documentId,
        input: { text: 'x'.repeat(64 * 1024) },
      }),
    ).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'input', message: 'Must be at most 64 KB as JSON.' }],
      },
    });
    expect(
      await answerOf(memberCookie, 'greeter', 'greet', {
        documentId,
        input: { text: 'x'.repeat(63 * 1024) },
      }),
    ).toMatchObject({ status: 200 });
    expect(callRunsOf(workerLog)).toHaveLength(before + 1);
  });

  it('answers 502 plugin_call_failed when the answer is over 64 KB or isn’t plain JSON', async () => {
    const documentId = await addDocument();

    for (const does of ['answers-big', 'answers-date']) {
      expect(
        await answerOf(memberCookie, 'greeter', 'greet', { documentId, input: { does } }),
      ).toMatchObject({ status: 502, body: { code: 'plugin_call_failed' } });
    }
  });

  it('fails only a call the manifest names but the code lacks, the plugin’s other calls still answering', async () => {
    const documentId = await addDocument();

    expect(await answerOf(memberCookie, 'greeter', 'absent', { documentId })).toMatchObject({
      status: 502,
      body: { code: 'plugin_call_failed', detail: 'Absent of Greeter failed.' },
    });
    expect(await answerOf(memberCookie, 'greeter', 'greet', { documentId })).toMatchObject({
      status: 200,
      body: { answer: { greeting: 'Hello, Omar Ali' } },
    });
  });
});
