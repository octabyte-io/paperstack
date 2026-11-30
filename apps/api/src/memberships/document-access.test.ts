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
import { signIn } from '../testing/users.js';

// "Salary agreement" in Contracts is limited to Sara at Can edit and Lena at Can view.
describe("a limited document's people when their membership changes", () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld;
  let calls: ReturnType<typeof documentAccessCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
    calls = documentAccessCalls(harness);
    world = await buildContractsWorld(harness, people);
    await calls.setLimited(world.salary, {
      limited: true,
      people: [
        { userId: people.sara.userId, level: 'edit' },
        { userId: people.lena.userId, level: 'view' },
      ],
    });
  });

  afterAll(async () => {
    await harness.stop();
  });

  const membership = (id: string, change: 'deactivate' | 'reactivate') =>
    callApi(harness.url, harness.cookie, 'POST', `/api/v1/memberships/${id}/${change}`);

  it('keeps a deactivated member on the list, and gives them it back on reactivation', async () => {
    expect((await membership(people.sara.membershipId, 'deactivate')).status).toBe(200);

    expect(json(await calls.read(world.salary)).body.people).toEqual([
      { user: people.lena.user, level: 'view', savedLevel: 'view' },
      { user: { ...people.sara.user, deactivated: true }, level: 'edit', savedLevel: 'edit' },
    ]);

    expect((await membership(people.sara.membershipId, 'reactivate')).status).toBe(200);
    const sara = await signIn(harness.url, people.sara);
    expect(json(await calls.document(world.salary, sara)).body).toMatchObject({
      limited: true,
      level: 'edit',
    });
  });

  it('takes someone removed from the organization off every list', async () => {
    await harness.sql('delete from memberships where id = $1', [people.lena.membershipId]);

    expect(json(await calls.read(world.salary)).body.people).toEqual([
      { user: people.sara.user, level: 'edit', savedLevel: 'edit' },
    ]);
    expect(
      await harness.sql('select 1 from document_people where membership_id = $1', [
        people.lena.membershipId,
      ]),
    ).toEqual([]);
  });
});
