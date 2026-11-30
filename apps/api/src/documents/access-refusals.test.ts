import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  documentAccessCalls,
  json,
} from '../testing/contracts-world.js';
import { addOtherOrganization } from '../testing/documents.js';
import { callApi, limitFolder, type RawAnswer } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

/** A problem answer's status and code. */
const refusal = (answer: RawAnswer) => [
  answer.status,
  (JSON.parse(answer.text) as { code?: string }).code,
];

// The same organization as the document access tests: "Contracts" names Sara (Manage access), Omar
// (Can edit) and Lena (Can view); "HR" is limited to Sara; Vic is a Viewer.
describe('who may change a document’s access, and the entries refused', () => {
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
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Every access call on document `id`, naming Lena, as `cookie`'s holder. */
  const everyCall = (id: string, cookie: string) => [
    () => calls.read(id, cookie),
    () => calls.setLimited(id, { limited: true }, cookie),
    () => calls.name(id, people.lena.userId, 'view', cookie),
    () => calls.unname(id, people.lena.userId, cookie),
  ];
  /** Everything the access calls could have changed. */
  const state = async () =>
    harness.sql(
      `select (select json_agg(d.limited order by d.id) from documents d) as limited,
              (select count(*)::int from document_people) as people`,
    );
  const limitSalary = (userId: string, level: string) =>
    calls.setLimited(world.salary, { limited: true, people: [{ userId, level }] });

  it("refuses a Viewer's role first, on a document they can see or not (not_allowed)", async () => {
    await limitSalary(people.sara.userId, 'edit');
    const before = await state();

    for (const id of [world.handbook, world.salary, unknownId]) {
      for (const call of everyCall(id, people.vic.cookie)) {
        expect(refusal(await call())).toEqual([403, 'not_allowed']);
      }
    }
    expect(await state()).toEqual(before);
  });

  it('answers a document someone can’t see exactly like a missing one, then a level below Manage access (level_too_low)', async () => {
    await limitSalary(people.sara.userId, 'edit');
    const before = await state();

    for (const [hidden, missing] of [
      [world.salary, unknownId],
      [world.payslip, 'not-a-uuid'],
    ] as const) {
      const ali = everyCall(hidden, people.ali.cookie);
      const unknown = everyCall(missing, people.ali.cookie);
      for (const [index, call] of ali.entries()) {
        const answer = await call();
        expect(answer).toEqual(await unknown[index]?.());
        expect(refusal(answer)).toEqual([404, 'document_not_found']);
      }
    }
    for (const call of everyCall(world.handbook, people.omar.cookie)) {
      expect(refusal(await call())).toEqual([403, 'level_too_low']);
    }
    for (const call of everyCall(world.salary, people.sara.cookie)) {
      expect(refusal(await call())).toEqual([403, 'level_too_low']);
    }
    expect(await state()).toEqual(before);
  });

  it('lets a Member with Manage access on the folder change a document there, and nobody below it', async () => {
    expect(json(await calls.read(world.salary, people.sara.cookie)).status).toBe(200);
    for (const call of everyCall(world.salary, people.omar.cookie)) {
      expect(refusal(await call())).toEqual([403, 'level_too_low']);
    }
  });

  it('refuses naming someone outside the organization, or by a malformed id (user_not_found)', async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await limitSalary(people.sara.userId, 'edit');

    for (const userId of [unknownId, 'nope', other.userId]) {
      expect(refusal(await calls.name(world.salary, userId, 'view'))).toEqual([
        404,
        'user_not_found',
      ]);
      expect(refusal(await calls.unname(world.salary, userId))).toEqual([404, 'user_not_found']);
    }
    await calls.setLimited(world.salary, { limited: false });
    expect(refusal(await limitSalary(unknownId, 'view'))).toEqual([404, 'user_not_found']);
    expect(json(await calls.read(world.salary)).body.limited).toBe(false);
  });

  it('refuses naming or removing the Owner or an Admin, who always have access (always_every_level)', async () => {
    await limitSalary(people.sara.userId, 'edit');

    for (const userId of [harness.owner.userId, people.ada.userId]) {
      expect(refusal(await calls.name(world.salary, userId, 'view'))).toEqual([
        409,
        'always_every_level',
      ]);
      expect(refusal(await calls.unname(world.salary, userId))).toEqual([
        409,
        'always_every_level',
      ]);
    }
  });

  it("refuses naming someone who can't see the document's folder (not_in_folder)", async () => {
    await calls.setLimited(world.payslip, { limited: true });

    expect(json(await calls.name(world.payslip, people.ali.userId, 'view'))).toEqual({
      status: 422,
      body: {
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'not_in_folder',
        detail: "Ali Raza can't see this document's folder, so they can't be added.",
      },
    });
    await calls.setLimited(world.payslip, { limited: false });
    expect(
      refusal(
        await calls.setLimited(world.payslip, {
          limited: true,
          people: [
            { userId: people.sara.userId, level: 'view' },
            { userId: people.ali.userId, level: 'view' },
          ],
        }),
      ),
    ).toEqual([422, 'not_in_folder']);
    expect(json(await calls.read(world.payslip)).body).toMatchObject({
      limited: false,
      people: [],
    });
  });

  it('refuses a level above what the role allows (level_above_folder)', async () => {
    await limitSalary(people.sara.userId, 'edit');

    expect(json(await calls.name(world.salary, people.vic.userId, 'upload'))).toEqual({
      status: 422,
      body: {
        type: 'about:blank',
        title: 'Unprocessable Entity',
        status: 422,
        code: 'level_above_folder',
        detail: "A document can't give Vic Viewer more than their role allows.",
      },
    });
    expect(json(await calls.name(world.salary, people.vic.userId, 'download')).status).toBe(200);
  });

  it('refuses a level above the role in the starting list, limiting nothing', async () => {
    expect(refusal(await limitSalary(people.vic.userId, 'manage'))).toEqual([
      422,
      'level_above_folder',
    ]);
    expect(json(await calls.read(world.salary)).body).toMatchObject({ limited: false, people: [] });
  });

  it('still refuses someone who lost the folder at their saved level (not_in_folder)', async () => {
    await limitSalary(people.lena.userId, 'view');
    await calls.unname(world.salary, people.lena.userId);
    await limitFolder(harness.url, harness.cookie, world.contracts, []);
    await callApi(
      harness.url,
      harness.cookie,
      'DELETE',
      `/api/v1/folders/${world.contracts}/access/people/${people.lena.userId}`,
    );

    expect(refusal(await calls.name(world.salary, people.lena.userId, 'view'))).toEqual([
      422,
      'not_in_folder',
    ]);
  });

  it('refuses a deactivated member not already on the list (user_deactivated)', async () => {
    await limitSalary(people.sara.userId, 'edit');
    await harness.sql('update memberships set deactivated_at = now() where id = $1', [
      people.lena.membershipId,
    ]);
    const answer = refusal(await calls.name(world.salary, people.lena.userId, 'view'));
    await harness.sql('update memberships set deactivated_at = null where id = $1', [
      people.lena.membershipId,
    ]);

    expect(answer).toEqual([409, 'user_deactivated']);
  });

  it('refuses people sent with following the folder, or the same person twice (validation_failed)', async () => {
    const sara = { userId: people.sara.userId, level: 'view' };

    for (const body of [
      { limited: false, people: [sara] },
      { limited: true, people: [sara, sara] },
      { limited: true, people: [{ userId: people.sara.userId, level: 'owner' }] },
      { limited: 'yes' },
    ]) {
      expect(refusal(await calls.setLimited(world.salary, body))).toEqual([
        400,
        'validation_failed',
      ]);
    }
    expect(refusal(await calls.name(world.salary, people.sara.userId, 'owner'))).toEqual([
      400,
      'validation_failed',
    ]);
  });
});
