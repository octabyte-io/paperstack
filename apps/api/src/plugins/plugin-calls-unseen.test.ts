import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callRunsOf } from '../testing/call-plugins.js';
import { addDocuments } from '../testing/documents.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// A plugin call from a tab, a fact line or a row-menu item on a document plugins can't see (a
// limited document, or one in a folder inside a limited folder) answers `404 document_not_found`
// before any plugin code runs (ADR 0111): hiding the entry is not the only wall.

describe('a plugin call from the ADR 0107 points on a document plugins can’t see', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let limited: string;
  let deepInLimited: string;

  /** Runs `call` of the extension points check on `documentId` as the Owner: status and body. */
  async function run(call: string, documentId: string) {
    const response = await fetch(
      `${stack.url}/api/v1/plugin-calls/${extensionPointsCheck}/${call}`,
      {
        method: 'POST',
        headers: { cookie: stack.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ documentId }),
      },
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** A new folder in `parentId` (the top when `null`), as the Owner made it; answers its id. */
  async function makeFolder(name: string, parentId: string | null): Promise<string> {
    const made = await callApi(stack.url, stack.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    return (JSON.parse(made.text) as { id: string }).id;
  }

  beforeAll(async () => {
    await addExtensionPointsCheck(folder);
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn(extensionPointsCheck, ['documents:read']);
    const [one = '', two = ''] = await addDocuments(stack.databaseUrl, stack.owner, 2);
    limited = one;
    deepInLimited = two;
    await limitDocument(stack.url, stack.cookie, limited, []);
    const hr = await makeFolder('HR', null);
    const payroll = await makeFolder('Payroll', hr);
    await stack.sql('update documents set folder_id = $2 where id = $1', [deepInLimited, payroll]);
    await limitFolder(stack.url, stack.cookie, hr, []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('runs the calls on a document plugins can see', async () => {
    const [open = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);
    const before = callRunsOf(workerLog, extensionPointsCheck).length;

    for (const call of ['history', 'facts', 'peek', 'mark'])
      expect(await run(call, open)).toMatchObject({ status: 200 });
    expect(callRunsOf(workerLog, extensionPointsCheck)).toHaveLength(before + 4);
  });

  it.each([
    ['the tab’s', 'history'],
    ['the fact lines’', 'facts'],
    ['a row-menu item’s read', 'peek'],
    ['a row-menu item’s change', 'mark'],
  ])('answers %s call 404 document_not_found, its code never run', async (_, call) => {
    const before = callRunsOf(workerLog, extensionPointsCheck).length;

    for (const documentId of [limited, deepInLimited])
      expect(await run(call, documentId)).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    expect(callRunsOf(workerLog, extensionPointsCheck)).toHaveLength(before);
  });
});
