import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { addOptions, valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('choosing one option on a select field', () => {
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

  /** A select field named Department with the options Finance and Legal, in that order. */
  async function department() {
    const field = await calls.addField('Department', 'select');
    const finance = await calls.addOption(field, 'Finance');
    const legal = await calls.addOption(field, 'Legal');
    return { field, finance, legal };
  }

  const optionNotFound = {
    status: 404,
    body: expect.objectContaining({ code: 'option_not_found' }) as unknown,
  };

  it('sets an option by its id, answers the whole document carrying it, and replaces it', async () => {
    const id = await addOne();
    const { field, finance, legal } = await department();

    const set = await calls.set(id, field, finance);
    const replaced = await calls.set(id, field, legal);

    expect(set).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: field, value: finance }] },
    });
    expect(replaced).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: field, value: legal }] },
    });
    expect((await calls.view(id)).body).toEqual(replaced.body);
  });

  it('clears the option with DELETE, and clearing an empty one is fine', async () => {
    const id = await addOne();
    const { field, finance } = await department();
    await calls.set(id, field, finance);

    const cleared = await calls.clear(id, field);
    const again = await calls.clear(id, field);

    expect(cleared).toMatchObject({ status: 200, body: { values: [] } });
    expect(again).toEqual(cleared);
  });

  it('moves updated at and by only when the option really changes', async () => {
    const id = await addOne();
    const { field, finance } = await department();
    const before = (await calls.view(id)).body;

    const set = await calls.set(id, field, finance, member.cookie);
    const again = await calls.set(id, field, finance);

    expect(set.body).toMatchObject({ updatedBy: { id: member.userId, name: 'Mo Diaz' } });
    expect(set.body.updatedAt).not.toBe(before.updatedAt);
    expect(again).toEqual({ status: 200, body: { ...set.body, level: 'manage' } });
  });

  it("answers 404 option_not_found for an unknown or malformed id, or another field's option", async () => {
    const id = await addOne();
    const { field } = await department();
    const sites = await calls.addField('Site', 'select');
    const berlin = await calls.addOption(sites, 'Berlin');

    for (const value of [crypto.randomUUID(), 'Finance', '', berlin]) {
      expect(await calls.set(id, field, value)).toEqual(optionNotFound);
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('answers 400 for a value that is not text', async () => {
    const id = await addOne();
    const { field, finance } = await department();

    for (const value of [12, null, [finance]]) {
      expect(await calls.set(id, field, value)).toMatchObject({
        status: 400,
        body: {
          code: 'validation_failed',
          errors: [{ field: 'value', message: 'Must be a string.' }],
        },
      });
    }
  });

  it('answers 404 document_not_found for a document in the Trash', async () => {
    const id = await addOne();
    const { field, finance } = await department();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    expect(await calls.set(id, field, finance)).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
  });

  it("keeps organizations apart: another organization's document or option is not found", async () => {
    const id = await addOne();
    const { field, finance } = await department();
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
    const [theirField] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Department', 'select', 1, $2) returning id::text`,
      [other.organizationId, other.userId],
    );
    await addOptions(harness.databaseUrl, String(theirField?.id), 1);
    const [theirOption] = await harness.sql(
      'select id::text from field_options where field_id = $1',
      [theirField?.id],
    );

    expect(await calls.set(theirs, field, finance)).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    expect(await calls.set(id, field, String(theirOption?.id))).toEqual(optionNotFound);
  });

  it('ends with exactly one option when five are chosen at once', async () => {
    const id = await addOne();
    const field = await calls.addField('Department', 'select');
    await addOptions(harness.databaseUrl, field, 5);
    const options = (
      await harness.sql('select id::text from field_options where field_id = $1', [field])
    ).map((row) => String(row.id));

    const answers = await Promise.all(options.map((option) => calls.set(id, field, option)));

    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);
    const { body } = await calls.view(id);
    expect(body.values).toEqual([{ fieldId: field, value: expect.any(String) as unknown }]);
  });

  it("counts documents in use with each option chosen, and the field's documents with any", async () => {
    const [first = '', second = '', trashed = ''] = await addDocuments(
      harness.databaseUrl,
      harness.owner,
      3,
    );
    const { field, finance, legal } = await department();
    await calls.set(first, field, finance);
    await calls.set(second, field, finance);
    await calls.set(trashed, field, legal);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-01T10:00:00Z');

    const response = await fetch(`${harness.url}/api/v1/fields`, {
      headers: { cookie: harness.cookie },
    });

    expect(await response.json()).toMatchObject({
      items: [
        {
          id: field,
          documentCount: 2,
          options: [
            { id: finance, documentCount: 2 },
            { id: legal, documentCount: 0 },
          ],
        },
      ],
    });
  });

  /** The value changes the audit log lists, newest first: each one's activity and details. */
  const valueChanges = async () =>
    (await recordedEntries(harness.url, harness.cookie))
      .filter(({ activity }) => activity.startsWith('document.field_'))
      .map(({ activity, details }) => [activity, details]);

  it('records the option chosen by name, before and after', async () => {
    const id = await addOne();
    const { field, finance, legal } = await department();

    await calls.set(id, field, finance);
    await calls.set(id, field, legal);
    await calls.set(id, field, legal);

    expect(await valueChanges()).toEqual([
      ['document.field_set', { field: 'Department', value: { from: 'Finance', to: 'Legal' } }],
      ['document.field_set', { field: 'Department', value: { from: null, to: 'Finance' } }],
    ]);
  });
});
