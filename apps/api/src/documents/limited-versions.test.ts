import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  documentAccessCalls,
  json,
} from '../testing/contracts-world.js';
import { limitDocument } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// "Contracts" names Sara (Manage access) and Omar (Can edit); Ali is named nowhere (the Default
// level, Can delete). "Salary agreement" in it is limited to Sara at Can edit and Omar at Can view.
describe('versions of a limited document', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld;
  let calls: ReturnType<typeof documentAccessCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
    calls = documentAccessCalls(harness);
  });

  beforeEach(async () => {
    world = await buildContractsWorld(harness, people);
    await limitDocument(harness.url, harness.cookie, world.salary, [
      { userId: people.sara.userId, level: 'edit' },
      { userId: people.omar.userId, level: 'view' },
    ]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const newVersion = (cookie: string) =>
    harness.addVersion(world.salary, [filePart('Salary agreement.txt', 'Signed', 'text/plain')], {
      cookie,
    });

  /** Salary agreement's rule as the Owner reads it: limited, and its people with their levels. */
  const rule = async () => json(await calls.read(world.salary)).body;

  /** The number of versions Salary agreement has. */
  const versionCount = async () =>
    Number(
      (
        await harness.sql('select count(*) as n from document_versions where document_id = $1', [
          world.salary,
        ])
      )[0]?.n,
    );

  it('lets Sara, at Can edit on it, add a version and restore an old one, keeping its rule', async () => {
    const before = await rule();

    expect((await newVersion(people.sara.cookie)).status).toBe(201);
    expect(await rule()).toEqual(before);
    const restored = await harness.restoreVersion(world.salary, 1, { cookie: people.sara.cookie });
    expect(restored.status).toBe(201);
    expect(restored.body).toMatchObject({ limited: true, level: 'edit' });

    expect(await rule()).toEqual(before);
    expect(before).toMatchObject({ limited: true });
    expect(await versionCount()).toBe(3);
  });

  it('refuses Omar, Can edit on Contracts but Can view on it, with level_too_low, adding nothing', async () => {
    const added = await newVersion(people.omar.cookie);
    const restored = await harness.restoreVersion(world.salary, 1, { cookie: people.omar.cookie });

    for (const answer of [added, restored]) {
      expect(answer.status).toBe(403);
      expect(answer.body).toMatchObject({ code: 'level_too_low' });
    }
    expect(await versionCount()).toBe(1);
  });

  it('answers Ali, off its list, with document_not_found', async () => {
    const added = await newVersion(people.ali.cookie);
    const restored = await harness.restoreVersion(world.salary, 1, { cookie: people.ali.cookie });

    for (const answer of [added, restored]) {
      expect(answer.status).toBe(404);
      expect(answer.body).toMatchObject({ code: 'document_not_found' });
    }
    expect(await versionCount()).toBe(1);
  });
});
