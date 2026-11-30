import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type BuiltWeb, startBuiltWeb } from '../testing/built-web.js';
import { capturedLines } from '../testing/captured-lines.js';
import { addFollower, turnOnFollower } from '../testing/follower-plugin.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { filePart, multipart } from '../testing/upload-harness.js';

// One request id follows the work (ADR 0130), on the whole stack: the built web app in front of
// the real api and worker, with a plugin that hears new documents and starts a job run. Web makes
// the id; an upload through web's `/api` forwarding (which web never logs itself, the api does)
// carries it into the api's line, the thumbnail and file-text jobs, the event's deliveries, and
// the plugin's job run with its own api call back in. A page web serves logs its own line, whose
// id the api's lines for that page's calls carry.

const { lines, logger, linesWith } = capturedLines();

/** A request id a visitor tries to plant; web always replaces it. */
const planted = 'feedface-1234-4abc-8def-0123456789ab';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('one upload traced end to end by its request id', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let web: BuiltWeb;

  beforeAll(async () => {
    await addFollower(folder);
    stack = await startPluginStack({ folder, apiLogger: logger, workerLogger: logger });
    await turnOnFollower(stack.url, stack.cookie, 'follower-key');
    web = await startBuiltWeb(stack.url);
  });

  afterAll(async () => {
    await web.stop();
    await stack.stop();
  });

  it("carries web's id from the upload into the api, both jobs, the deliveries and the plugin's job run", async () => {
    const { body, contentType } = multipart([filePart('notes.txt', 'Hello there', 'text/plain')]);
    const uploaded = await fetch(`${web.url}/api/v1/documents`, {
      method: 'POST',
      headers: { cookie: stack.cookie, 'content-type': contentType, 'x-request-id': planted },
      body,
    });
    expect(uploaded.status).toBe(201);
    const requestId = uploaded.headers.get('x-request-id') ?? '';
    expect(requestId).toMatch(uuid);
    expect(requestId).not.toBe(planted);
    const { id } = (await uploaded.json()) as { id: string };

    const traced = { requestId };
    await linesWith({
      ...traced,
      message: 'Request ended',
      method: 'POST',
      path: '/api/v1/documents',
      status: 201,
    });
    const [version] = await stack.sql('select id from document_versions where document_id = $1', [
      id,
    ]);
    for (const queue of ['thumbnails', 'file-texts']) {
      await linesWith({ ...traced, queue, versionId: version?.id, message: 'Job done' });
    }
    const [event] = await stack.sql(
      "select id from events where name = 'document.created' and request_id = $1",
      [requestId],
    );
    for (const handler of ['thumbnail', 'search-text']) {
      await linesWith({ ...traced, eventId: event?.id, handler, message: 'Delivery done' });
    }
    const [done] = await linesWith({ ...traced, plugin: 'follower', message: 'Job item done' });
    const [run] = await stack.sql('select request_id from plugin_job_runs where id = $1', [
      done?.runId,
    ]);
    expect(run?.request_id).toBe(requestId);
    await linesWith({
      ...traced,
      plugin: 'follower',
      message: 'Request ended',
      path: `/api/v1/documents/${id}`,
    });
    expect(lines.some((line) => line.requestId === planted)).toBe(false);
  });

  it('logs a page web serves under an id the api lines of its calls carry', async () => {
    const page = await fetch(`${web.url}/`, {
      headers: { cookie: stack.cookie, 'x-request-id': planted },
    });
    expect(page.status).toBe(200);
    await page.text();

    const served = await vi.waitFor(
      () => {
        const line = web.lines().find((one) => one.message === 'Request ended' && one.path === '/');
        expect(line).toMatchObject({ app: 'web', method: 'GET', status: 200 });
        return line;
      },
      { timeout: 10_000, interval: 50 },
    );
    expect(served?.requestId).toMatch(uuid);
    expect(served?.requestId).not.toBe(planted);
    await linesWith({ requestId: served?.requestId, message: 'Request ended', method: 'GET' });
  });
});
