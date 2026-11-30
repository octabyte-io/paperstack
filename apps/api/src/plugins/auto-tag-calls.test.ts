import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, roomyPluginTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { addPerson, signIn } from '../testing/users.js';

// The built "Auto-tag by file type" example's plugin calls (ADR 0086) run by the real api and
// worker: Omar, a Member, presses Re-tag on a PDF while tagging new documents is switched off,
// then asks why it has its tag, and re-tags a selection with its "Re-tag" list action (ADR 0110),
// which starts its job on just those documents. Its copy has a name of its own, as other tests
// install the example at the same time.

const name = 'auto-tag-calls';

describe('the Auto-tag by file type example’s calls', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let omar: Awaited<ReturnType<typeof addPerson>>;
  let omarCookie: string;
  let viewerCookie: string;

  beforeAll(async () => {
    await folder.addAutoTag(name);
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    await steps.turnOn(name, ['documents:write', 'tags:write']);
    const saved = await callApi(
      stack.url,
      stack.cookie,
      'PATCH',
      `/api/v1/plugins/${name}/settings`,
      {
        settings: { tagByFileType: false },
      },
    );
    expect(saved.status).toBe(200);
    omar = await addPerson(stack.databaseUrl, stack.owner.organizationId, 'member', {
      name: 'Omar Ali',
      email: 'omar@example.com',
    });
    omarCookie = await signIn(stack.url, omar);
    viewerCookie = await signIn(
      stack.url,
      await addPerson(stack.databaseUrl, stack.owner.organizationId, 'viewer'),
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Runs call `call` on document `documentId` as `cookie`'s holder: its status and body. */
  async function run(cookie: string, call: string, documentId: string) {
    const response = await fetch(`${stack.url}/api/v1/plugin-calls/${name}/${call}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentId }),
    });
    return { status: response.status, body: await response.json() };
  }

  /** A PDF named Invoice.pdf, added straight in the database (so no event tags it). */
  async function addInvoice(): Promise<string> {
    const [id = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);
    await stack.sql('update documents set title = $2 where id = $1', [id, 'Invoice.pdf']);
    return id;
  }

  const tagsOn = async (documentId: string) => {
    const { text } = await callApi(
      stack.url,
      stack.cookie,
      'GET',
      `/api/v1/documents/${documentId}`,
    );
    return (JSON.parse(text) as { tags: { name: string }[] }).tags.map((tag) => tag.name);
  };

  it('Re-tag tags the PDF with tagging switched off, and the reason call then says why', async () => {
    const documentId = await addInvoice();

    expect(await run(omarCookie, 'reason', documentId)).toEqual({
      status: 200,
      body: { answer: { tag: null, reason: null } },
    });
    expect(await run(omarCookie, 'retag', documentId)).toEqual({
      status: 200,
      body: { answer: { message: 'Tagged PDF' } },
    });

    expect(await tagsOn(documentId)).toEqual(['PDF']);
    expect(await run(omarCookie, 'reason', documentId)).toEqual({
      status: 200,
      body: { answer: { tag: 'PDF', reason: 'File type is PDF' } },
    });
  });

  it('logs who pressed Re-tag as the person, and the tag it added as the plugin', async () => {
    const documentId = await addInvoice();

    await run(omarCookie, 'retag', documentId);

    const entries = (await readAuditLog(stack.url, stack.cookie)).filter(
      ({ subject }) => subject.id === documentId,
    );
    // Newest first: the plugin's tag after the person's click.
    expect(entries).toEqual([
      expect.objectContaining({
        activity: 'document.tag_added',
        doer: expect.objectContaining({ kind: 'plugin', name: 'Auto-tag by file type' }) as unknown,
      }),
      expect.objectContaining({
        activity: 'plugin.call_run',
        doer: expect.objectContaining({
          kind: 'person',
          userId: omar.userId,
          name: 'Omar Ali',
        }) as unknown,
        subject: { kind: 'document', id: documentId, name: 'Invoice.pdf' },
        details: {
          plugin: name,
          pluginName: 'Auto-tag by file type',
          call: 'retag',
          label: 'Re-tag',
        },
      }),
    ]);
  });

  it('refuses a Viewer Re-tag with 403 not_allowed, tagging nothing and logging nothing', async () => {
    const documentId = await addInvoice();

    expect(await run(viewerCookie, 'retag', documentId)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await tagsOn(documentId)).toEqual([]);
    expect(
      (await readAuditLog(stack.url, stack.cookie)).filter(
        ({ subject }) => subject.id === documentId,
      ),
    ).toEqual([]);
  });

  /** Starts the Re-tag list action on `documentIds` as Omar, and answers the run once it ended. */
  async function retagMany(documentIds: readonly string[]) {
    const started = await fetch(`${stack.url}/api/v1/plugin-list-actions/${name}/retag-many`, {
      method: 'POST',
      headers: { cookie: omarCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ documentIds }),
    });
    expect(started.status).toBe(200);
    const { id } = (await started.json()) as { id: string };
    return vi.waitFor(
      async () => {
        const read = await fetch(`${stack.url}/api/v1/plugin-list-actions/${name}/runs/${id}`, {
          headers: { cookie: omarCookie },
        });
        const run = (await read.json()) as Record<string, unknown>;
        expect(run.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
        return run;
      },
      { timeout: 30_000, interval: 100 },
    );
  }

  it('the Re-tag list action tags just the selected documents with tagging switched off, its run reading "Tag by file type"', async () => {
    const [first, second, left] = await Promise.all([addInvoice(), addInvoice(), addInvoice()]);

    const run = await retagMany([first, second]);

    expect(run).toMatchObject({
      job: 'tag-existing',
      jobLabel: 'Tag by file type',
      state: 'finished',
      itemCount: 2,
      doneCount: 2,
      failedDocumentIds: [],
    });
    expect([await tagsOn(first), await tagsOn(second), await tagsOn(left)]).toEqual([
      ['PDF'],
      ['PDF'],
      [],
    ]);
  });

  it('logs the Re-tag start as Omar, with the count, and each tag it added as the plugin', async () => {
    const ids = [await addInvoice(), await addInvoice()];

    const run = await retagMany(ids);

    const [start] = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.list_action_run');
    expect(start).toMatchObject({
      doer: { kind: 'person', userId: omar.userId, name: 'Omar Ali' },
      details: { plugin: name, action: 'retag-many', label: 'Re-tag', documents: 2, run: run.id },
    });
    const changes = (await readAuditLog(stack.url, stack.cookie)).filter(({ subject }) =>
      ids.includes(subject.id),
    );
    expect(changes.map(({ activity, doer }) => [activity, doer.kind])).toEqual([
      ['document.tag_added', 'plugin'],
      ['document.tag_added', 'plugin'],
    ]);
  });

  it('as a copy that isn’t official, its settings section shows sandboxed, and Clear auto-tag history run from it clears its records for the Owner while the tags stay', async () => {
    const documentId = await addInvoice();
    expect((await run(omarCookie, 'retag', documentId)).status).toBe(200);
    const read = await callApi(stack.url, stack.cookie, 'GET', `/api/v1/plugins/${name}`);
    expect(JSON.parse(read.text)).toMatchObject({
      official: 'no',
      settingsSection: {
        key: 'rules',
        settingsCalls: ['rules', 'clear-history'],
        file: null,
        frame: expect.stringMatching(
          new RegExp(`^/api/v1/plugins/${name}/ui/[0-9a-f]{64}/frame$`, 'u'),
        ) as unknown,
      },
    });

    const cleared = await fetch(`${stack.url}/api/v1/plugin-calls/${name}/clear-history`, {
      method: 'POST',
      headers: { cookie: stack.cookie, 'content-type': 'application/json' },
      body: '{}',
    });

    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({
      answer: { message: expect.stringMatching(/^Cleared \d+ records?$/u) as unknown },
    });
    expect(await run(omarCookie, 'history', documentId)).toEqual({
      status: 200,
      body: { answer: { records: [] } },
    });
    expect(await tagsOn(documentId)).toEqual(['PDF']);
  });
});
