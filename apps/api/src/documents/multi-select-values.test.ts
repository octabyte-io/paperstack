import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { addOptions, valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('ticking options of a multi-select field', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, so any change of its updated time shows. */
  async function addOne(): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return String(id);
  }

  /** A multi-select field named Regions with the options EU, US and APAC, in that order. */
  async function regions() {
    const field = await calls.addField('Regions', 'multi_select');
    const eu = await calls.addOption(field, 'EU');
    const us = await calls.addOption(field, 'US');
    const apac = await calls.addOption(field, 'APAC');
    return { field, eu, us, apac };
  }

  const add = (id: string, field: string, option: string, cookie?: string) =>
    calls.tick('PUT', id, field, option, cookie);
  const remove = (id: string, field: string, option: string) =>
    calls.tick('DELETE', id, field, option);

  const optionNotFound = {
    status: 404,
    body: expect.objectContaining({ code: 'option_not_found' }) as unknown,
  };

  it("adds options one at a time, answering them in the field's option order, not the order ticked", async () => {
    const id = await addOne();
    const { field, eu, us, apac } = await regions();

    await add(id, field, apac);
    const added = await add(id, field, eu);
    const again = await add(id, field, eu);

    expect(added).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: field, value: [eu, apac] }] },
    });
    expect(again).toEqual(added);
    expect((await calls.view(id)).body).toEqual(added.body);
    expect(us).toEqual(expect.any(String));
  });

  it('removes one option, keeping the others, and removing one not there is fine', async () => {
    const id = await addOne();
    const { field, eu, us, apac } = await regions();
    await add(id, field, eu);
    await add(id, field, us);

    const removed = await remove(id, field, eu);
    const notThere = await remove(id, field, apac);
    const last = await remove(id, field, us);

    expect(removed).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: field, value: [us] }] },
    });
    expect(notThere).toEqual(removed);
    expect(last).toMatchObject({ status: 200, body: { values: [] } });
  });

  it('clears every option with the field-level DELETE', async () => {
    const id = await addOne();
    const { field, eu, us } = await regions();
    await add(id, field, eu);
    await add(id, field, us);

    expect(await calls.clear(id, field)).toMatchObject({ status: 200, body: { values: [] } });
  });

  it("follows the field's option order when an option is moved, on every document", async () => {
    const [first = '', second = ''] = await addDocuments(harness.databaseUrl, harness.owner, 2);
    const { field, eu, us, apac } = await regions();
    await add(first, field, eu);
    await add(first, field, apac);
    await add(second, field, eu);
    await add(second, field, us);
    await add(second, field, apac);

    expect(await calls.moveOption(field, apac, eu)).toBe(200);

    expect((await calls.view(first)).body).toMatchObject({ values: [{ value: [apac, eu] }] });
    expect((await calls.view(second)).body).toMatchObject({ values: [{ value: [apac, eu, us] }] });
  });

  it('moves updated at and by only when the options really change', async () => {
    const id = await addOne();
    const { field, eu, us } = await regions();
    const before = (await calls.view(id)).body;

    const notThere = await remove(id, field, eu);
    const added = await add(id, field, eu, member.cookie);
    const again = await add(id, field, eu);
    const stillNotThere = await remove(id, field, us);

    expect(notThere.body).toMatchObject({
      updatedAt: before.updatedAt,
      updatedBy: before.updatedBy,
    });
    expect(added.body).toMatchObject({ updatedBy: { id: member.userId, name: 'Mo Diaz' } });
    expect(added.body.updatedAt).not.toBe(before.updatedAt);
    const asOwner = { ...added, body: { ...added.body, level: 'manage' } };
    expect(again).toEqual(asOwner);
    expect(stillNotThere).toEqual(asOwner);
  });

  it('refuses the field-level PUT with a 400 pointing to the per-option call', async () => {
    const id = await addOne();
    const { field, eu } = await regions();

    expect(await calls.set(id, field, eu)).toEqual({
      status: 400,
      body: expect.objectContaining({
        code: 'use_option_calls',
        detail: expect.stringContaining('/options/') as unknown,
      }) as unknown,
    });
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('refuses the per-option call on a select field with a 400 pointing to the field-level PUT', async () => {
    const id = await addOne();
    const department = await calls.addField('Department', 'select');
    const finance = await calls.addOption(department, 'Finance');

    for (const method of ['PUT', 'DELETE'] as const) {
      expect(await calls.tick(method, id, department, finance)).toEqual({
        status: 400,
        body: expect.objectContaining({
          code: 'use_field_call',
          detail: expect.stringContaining('PUT /api/v1/documents/{id}/fields/{fieldId}') as unknown,
        }) as unknown,
      });
    }
  });

  it('refuses the per-option call on a field without options with a 400', async () => {
    const id = await addOne();
    const option = crypto.randomUUID();

    for (const type of ['text', 'number', 'user']) {
      const field = await calls.addField(`A ${type}`, type);
      expect(await add(id, field, option)).toMatchObject({
        status: 400,
        body: { code: 'field_has_no_options' },
      });
    }
  });

  it("answers 404 option_not_found for an unknown or malformed id, or another field's option", async () => {
    const id = await addOne();
    const { field } = await regions();
    const sites = await calls.addField('Sites', 'multi_select');
    const berlin = await calls.addOption(sites, 'Berlin');

    for (const option of [crypto.randomUUID(), 'EU', berlin]) {
      expect(await add(id, field, option)).toEqual(optionNotFound);
      expect(await remove(id, field, option)).toEqual(optionNotFound);
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('answers 404 field_not_found for an unknown field', async () => {
    const id = await addOne();
    const { eu } = await regions();

    expect(await add(id, crypto.randomUUID(), eu)).toMatchObject({
      status: 404,
      body: { code: 'field_not_found' },
    });
  });

  it('answers 404 document_not_found for a document in the Trash', async () => {
    const id = await addOne();
    const { field, eu } = await regions();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    for (const method of ['PUT', 'DELETE'] as const) {
      expect(await calls.tick(method, id, field, eu)).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    }
  });

  it("keeps organizations apart: another organization's document or option is not found", async () => {
    const id = await addOne();
    const { field, eu } = await regions();
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
    const [theirField] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Regions', 'multi_select', 1, $2) returning id::text`,
      [other.organizationId, other.userId],
    );
    await addOptions(harness.databaseUrl, String(theirField?.id), 1);
    const [theirOption] = await harness.sql(
      'select id::text from field_options where field_id = $1',
      [theirField?.id],
    );

    expect(await add(theirs, field, eu)).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    expect(await add(id, field, String(theirOption?.id))).toEqual(optionNotFound);
    expect(await remove(id, field, String(theirOption?.id))).toEqual(optionNotFound);
  });

  it('keeps every option when five different ones are added at once', async () => {
    const id = await addOne();
    const field = await calls.addField('Regions', 'multi_select');
    await addOptions(harness.databaseUrl, field, 5);
    const options = (
      await harness.sql(
        'select id::text from field_options where field_id = $1 order by position',
        [field],
      )
    ).map((row) => String(row.id));

    const answers = await Promise.all(options.map((option) => add(id, field, option)));

    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: field, value: options }],
    });
  });

  it('counts each document once for the field, and each option it has', async () => {
    const id = await addOne();
    const { field, eu, us } = await regions();
    await add(id, field, eu);
    await add(id, field, us);

    const response = await fetch(`${harness.url}/api/v1/fields`, {
      headers: { cookie: harness.cookie },
    });

    expect(await response.json()).toMatchObject({
      items: [
        {
          id: field,
          documentCount: 1,
          options: [{ documentCount: 1 }, { documentCount: 1 }, { documentCount: 0 }],
        },
      ],
    });
  });

  /** The value changes the audit log lists, newest first: each one's activity and details. */
  const valueChanges = async () =>
    (await recordedEntries(harness.url, harness.cookie))
      .filter(({ activity }) => activity.startsWith('document.field_'))
      .map(({ activity, details }) => [activity, details]);

  it('records each option ticked or unticked with the names chosen before and after, cleared when none is left', async () => {
    const id = await addOne();
    const { field, eu, us } = await regions();

    await add(id, field, us);
    await add(id, field, eu);
    await add(id, field, eu);
    await remove(id, field, us);
    await remove(id, field, eu);

    expect(await valueChanges()).toEqual([
      ['document.field_cleared', { field: 'Regions', value: { from: ['EU'], to: null } }],
      ['document.field_set', { field: 'Regions', value: { from: ['EU', 'US'], to: ['EU'] } }],
      ['document.field_set', { field: 'Regions', value: { from: ['US'], to: ['EU', 'US'] } }],
      ['document.field_set', { field: 'Regions', value: { from: null, to: ['US'] } }],
    ]);
  });
});
