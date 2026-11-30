import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { sample } from '../testing/samples.js';
import { filePart } from '../testing/upload-harness.js';

// The built "Auto-tag by file type" example's "Tag existing documents" command (ADR 0075, ADR 0081):
// an organization uploads its documents before the plugin is there, the Owner turns it on and clicks
// the command, and the worker tags each document it can see by its file type, one job item each.
// Named `existing-tag` here, as its database logins are server-wide.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 100 });

describe('auto-tag’s Tag existing documents command', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addAutoTag('existing-tag');
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Uploads file `name` with `body` as `contentType`, and answers the new document's id. */
  const upload = async (name: string, body: Buffer | string, contentType: string) => {
    const answer = await stack.upload([filePart(name, body, contentType)]);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  };

  /** The names of the tags on document `documentId`, as the Owner sees them. */
  const tagsOn = async (documentId: string) => {
    const { text } = await callApi(
      stack.url,
      stack.cookie,
      'GET',
      `/api/v1/documents/${documentId}`,
    );
    return (JSON.parse(text) as { tags: { name: string }[] }).tags.map(({ name }) => name);
  };

  it('tags every document the plugin can see by its file type, not a limited or trashed one, and the run ends finished', async () => {
    const documents = {
      pdf: await upload('invoice.pdf', await sample('pdf'), 'application/pdf'),
      png: await upload('receipt.png', await sample('png'), 'image/png'),
      docx: await upload('letter.docx', await sample('docx'), 'application/octet-stream'),
      xlsx: await upload('budget.xlsx', await sample('xlsx'), 'application/octet-stream'),
      txt: await upload('notes.txt', 'Call the bank on Monday.', 'text/plain'),
    };
    const trashed = await upload('old.pdf', await sample('pdf'), 'application/pdf');
    expect(
      (await callApi(stack.url, stack.cookie, 'DELETE', `/api/v1/documents/${trashed}`)).status,
    ).toBe(204);
    // A limited document is one no plugin sees (ADR 0061).
    const limited = await upload('salary.txt', 'Raise from March.', 'text/plain');
    expect(
      (
        await callApi(
          stack.url,
          stack.cookie,
          'PUT',
          `/api/v1/documents/${limited}/access/limited`,
          {
            limited: true,
          },
        )
      ).status,
    ).toBe(200);
    await steps.turnOn('existing-tag', ['documents:write', 'tags:write']);

    const started = await postPlugin(
      stack.url,
      stack.cookie,
      'existing-tag/commands/tag-existing/run',
    );

    expect(started).toMatchObject({
      status: 200,
      body: { job: 'tag-existing', command: 'tag-existing', startedHow: 'command' },
    });
    const run = await waitUntil(async () => {
      const { body } = await callPlugin(
        stack.url,
        stack.cookie,
        'GET',
        `existing-tag/runs/${String(started.body.id)}`,
      );
      expect(body.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return body;
    });
    // The run reads by its job's label, whoever started it; the command keeps its own.
    expect(run).toMatchObject({
      jobLabel: 'Tag by file type',
      command: 'tag-existing',
      state: 'finished',
      itemCount: 5,
      doneCount: 5,
      failedCount: 0,
      failedItems: [],
    });
    expect({
      pdf: await tagsOn(documents.pdf),
      png: await tagsOn(documents.png),
      docx: await tagsOn(documents.docx),
      xlsx: await tagsOn(documents.xlsx),
      txt: await tagsOn(documents.txt),
      limited: await tagsOn(limited),
    }).toEqual({
      pdf: ['PDF'],
      png: ['Image'],
      docx: ['Word'],
      xlsx: ['Spreadsheet'],
      txt: ['Text'],
      limited: [],
    });
  });
});
