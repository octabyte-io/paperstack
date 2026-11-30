import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack, roomyPluginTimings } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// The built "Auto-tag by file type" example keeps a record of each tag it adds through `ctx.db`,
// in its own table, for the organization whose event it handles: Acme Docs (organization A) turns
// it on, while Other Co's (organization B) rows are added straight into the table. Its copy has a
// name of its own, as the example's test installs the example as `auto-tag` at the same time.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

describe('the records Auto-tag keeps', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let organizationA: string;
  let organizationB: string;

  beforeAll(async () => {
    await folder.addAutoTag('auto-tag-records');
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    organizationA = stack.owner.organizationId;
    ({ organizationId: organizationB } = await addOtherOrganization(stack.databaseUrl));
    await steps.turnOn('auto-tag-records', ['documents:write', 'tags:write']);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const recordsOf = (documentId: string) =>
    stack.sql(
      `select organization_id::text = $2 as of_a, tag_name, reason, version_number
       from plugin_auto_tag_records.tagged_documents where document_id = $1 order by of_a`,
      [documentId, organizationA],
    );

  it('records each tag it adds for the organization, and forgets the document once it is gone', async () => {
    const documentId = await steps.upload('notes.txt');

    await waitUntil(async () => {
      expect(await recordsOf(documentId)).toEqual([
        { of_a: true, tag_name: 'Text', reason: 'File type is Text', version_number: 1 },
      ]);
    });

    // Organization B's row about the same id (ids are plain values, never shared rows).
    await stack.sql(
      `insert into plugin_auto_tag_records.tagged_documents (organization_id, document_id, tag_name, reason)
       values ($1, $2, 'PDF', 'File type is PDF')`,
      [organizationB, documentId],
    );
    expect(
      (await callApi(stack.url, stack.cookie, 'DELETE', `/api/v1/documents/${documentId}`)).status,
    ).toBe(204);
    expect(
      (await callApi(stack.url, stack.cookie, 'DELETE', `/api/v1/trash/${documentId}`)).status,
    ).toBe(204);

    await waitUntil(async () => {
      expect(await recordsOf(documentId)).toEqual([
        { of_a: false, tag_name: 'PDF', reason: 'File type is PDF', version_number: null },
      ]);
    });
  });
});
