import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack, roomyPluginTimings } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// The built "Auto-tag by file type" example (ADR 0081) as an admin would drop it in: the real api
// and worker run it in its own process, and its `ctx.api` calls tag the upload.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

describe('the Auto-tag by file type example', () => {
  // Its own copy's name: the plugin UI test keeps "auto-tag" itself, as only that name is official.
  const name = 'auto-tag-example';
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addAutoTag(name);
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('tags a new upload by its file type once turned on, logging the tag it added by ids only', async () => {
    await steps.turnOn(name, ['documents:write', 'tags:write']);

    const documentId = await steps.upload('notes.txt');

    const tagId = await waitUntil(async () => {
      const { text } = await callApi(
        stack.url,
        stack.cookie,
        'GET',
        `/api/v1/documents/${documentId}`,
      );
      const tags = (JSON.parse(text) as { tags: { id: string; name: string; color: string }[] })
        .tags;
      expect(tags).toEqual([expect.objectContaining({ name: 'Text', color: 'gray' })]);
      return tags[0]?.id ?? '';
    });
    // The plugin's log line crosses from its process to the worker's log after the tag is saved.
    await waitUntil(() => {
      expect(workerLog.from(`plugin:${name}`)).toContainEqual({
        level: 'log',
        message: `Added tag ${tagId} to document ${documentId}`,
      });
    });
    expect(JSON.stringify(workerLog.from(`plugin:${name}`))).not.toMatch(/notes|Text/);
  });

  /** The names of the tags on document `documentId`. */
  const tagsOn = async (documentId: string) => {
    const { text } = await callApi(
      stack.url,
      stack.cookie,
      'GET',
      `/api/v1/documents/${documentId}`,
    );
    return (JSON.parse(text) as { tags: { name: string }[] }).tags.map(({ name }) => name);
  };

  const saveSettings = async (settings: Record<string, unknown>) => {
    const saved = await callApi(
      stack.url,
      stack.cookie,
      'PATCH',
      `/api/v1/plugins/${name}/settings`,
      {
        settings,
      },
    );
    expect(saved.status).toBe(200);
  };

  it('uses a renamed tag from the next upload on, and adds no tag once switched off', async () => {
    await saveSettings({ textTag: 'Notes' });
    const renamed = await steps.upload('minutes.txt');
    await waitUntil(async () => {
      expect(await tagsOn(renamed)).toEqual(['Notes']);
    });

    await saveSettings({ tagByFileType: false });
    const untagged = await steps.upload('draft.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', untagged, `plugin:${name}`)).toMatchObject({
        state: 'done',
      });
    });
    expect(await tagsOn(untagged)).toEqual([]);
  });
});
