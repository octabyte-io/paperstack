import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  documentAccessCalls,
  json,
} from '../testing/contracts-world.js';
import { callApi } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// "Salary agreement" in Contracts is limited to Sara at Can view, though Contracts gives her
// Manage access; Omar has Can edit on Contracts and isn't on the document's list.
describe('POST /api/v1/documents/tags with a limited document among the ids', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld;
  let tag: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
    world = await buildContractsWorld(harness, people);
    await documentAccessCalls(harness).setLimited(world.salary, {
      limited: true,
      people: [{ userId: people.sara.userId, level: 'view' }],
    });
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/tags', {
      name: 'Signed',
    });
    tag = (JSON.parse(made.text) as { id: string }).id;
  });

  afterAll(async () => {
    await harness.stop();
  });

  const tagBoth = (cookie: string, hidden = world.salary) =>
    callApi(harness.url, cookie, 'POST', '/api/v1/documents/tags', {
      documentIds: [world.handbook, hidden],
      add: [tag],
    });
  const tagged = () => harness.sql('select document_id::text from document_tags');

  it('answers someone off its list as for a missing document, tagging nothing', async () => {
    const missing = await tagBoth(people.omar.cookie, unknownId);
    const hidden = await tagBoth(people.omar.cookie);

    expect(json(hidden)).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    expect(hidden.text.replaceAll(world.salary, unknownId)).toBe(missing.text);
    expect(await tagged()).toEqual([]);
  });

  it('refuses someone on its list below Edit on it, tagging nothing (level_too_low)', async () => {
    expect(json(await tagBoth(people.sara.cookie))).toMatchObject({
      status: 403,
      body: { code: 'level_too_low' },
    });
    expect(await tagged()).toEqual([]);
  });

  it('tags it for an Admin', async () => {
    expect((await tagBoth(people.ada.cookie)).status).toBe(200);
  });
});
