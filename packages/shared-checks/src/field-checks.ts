// The rules of fields the test environment copies exactly, checked through the real api-client as
// a person: names taken and not found, the shared limits, the order of fields and options, and a
// document's values by each type's rules, with every number from the shared limits.
import { fieldNameMaxLength, fieldOptionsMax, textValueMaxLength } from '@paperstack/limits';
import type { PaperStack } from '@octabyte-io/paperstack-api-client';
import { expect } from 'vitest';

import { type CheckGroup, unique } from './check.js';
import { fieldWithOption, newField } from './field-normal-cases.js';
import { upload } from './files.js';
import { addPerson } from './people.js';
import { expectProblem, fieldErrors, refusalOf } from './problems.js';

const fields: CheckGroup = {
  name: 'fields',
  checks: [
    {
      name: 'refuse a name another field has, ignoring case, with 409 field_name_taken carrying it',
      run: async ({ person }) => {
        const amount = await newField(person, 'number', 'Amount');

        const refused = await refusalOf(
          person.fields.create({ body: { name: ` ${amount.name.toUpperCase()} `, type: 'text' } }),
        );

        expectProblem(refused, 409, 'field_name_taken', { field: amount });
      },
    },
    {
      name: 'answer an unknown or malformed field id with 404 field_not_found',
      run: async ({ person }) => {
        for (const id of [crypto.randomUUID(), 'not-an-id']) {
          expectProblem(
            await refusalOf(person.fields.delete({ path: { id } })),
            404,
            'field_not_found',
          );
        }
      },
    },
    {
      name: 'refuse a name longer than the shared limit, and allowMultiple on a field not of users',
      run: async ({ person }) => {
        const refused = await refusalOf(
          person.fields.create({
            body: { name: 'x'.repeat(fieldNameMaxLength + 1), type: 'text', allowMultiple: true },
          }),
        );

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(
            ['name', `Must be at most ${String(fieldNameMaxLength)} characters.`],
            ['allowMultiple', 'Only user fields take this setting.'],
          ),
        );
      },
    },
    {
      name: 'move a field directly above another, and count each change on the field',
      run: async ({ person }) => {
        const first = await newField(person, 'text');
        const second = await newField(person, 'text');

        const moved = await person.fields.update({
          path: { id: second.id },
          body: { before: first.id },
        });
        const ids = (await person.fields.list()).items.map((field) => field.id);

        expect(moved).toEqual(second);
        expect(ids.indexOf(second.id)).toBe(ids.indexOf(first.id) - 1);
      },
    },
    {
      name: 'take a deleted field’s value off every document',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const field = await newField(person, 'text');
        await person.documents.setFieldValue({
          path: { id, fieldId: field.id },
          body: { value: 'Acme' },
        });

        await person.fields.delete({ path: { id: field.id } });

        expect((await person.documents.get({ path: { id } })).values).toEqual([]);
      },
    },
  ],
};

const options: CheckGroup = {
  name: 'options',
  checks: [
    {
      name: 'refuse a name another option of the field has with 409 option_name_taken carrying it',
      run: async ({ person }) => {
        const { field, option } = await fieldWithOption(person, 'select');

        const refused = await refusalOf(
          person.fields.createOption({ path: { id: field.id }, body: { name: option.name } }),
        );

        expectProblem(refused, 409, 'option_name_taken', { option });
      },
    },
    {
      name: 'refuse options on a field without them, and answer an unknown option as not found',
      run: async ({ person }) => {
        const text = await newField(person, 'text');
        const { field } = await fieldWithOption(person, 'select');

        const added = await refusalOf(
          person.fields.createOption({ path: { id: text.id }, body: { name: 'Paid' } }),
        );
        const changed = await refusalOf(
          person.fields.updateOption({
            path: { id: field.id, optionId: crypto.randomUUID() },
            body: { color: 'red' },
          }),
        );

        expectProblem(added, 400, 'field_has_no_options');
        expectProblem(changed, 404, 'option_not_found');
      },
    },
    {
      name: 'stop at the shared limit with 409 too_many_options',
      run: async ({ person }) => {
        const field = await newField(person, 'select', 'Status');
        for (let index = 0; index < fieldOptionsMax; index += 1) {
          await person.fields.createOption({
            path: { id: field.id },
            body: { name: `Option ${String(index)}` },
          });
        }

        const refused = await refusalOf(
          person.fields.createOption({ path: { id: field.id }, body: { name: 'One more' } }),
        );

        expectProblem(refused, 409, 'too_many_options');
      },
    },
    {
      name: 'list a document’s chosen options in the field’s order, and leave a select empty once its option is removed',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const { field, option: first } = await fieldWithOption(person, 'multi_select');
        const second = await person.fields.createOption({
          path: { id: field.id },
          body: { name: unique('Sent') },
        });
        const select = await fieldWithOption(person, 'select');
        await person.documents.addFieldOption({
          path: { id, fieldId: field.id, optionId: second.id },
        });
        await person.documents.addFieldOption({
          path: { id, fieldId: field.id, optionId: first.id },
        });
        await person.documents.setFieldValue({
          path: { id, fieldId: select.field.id },
          body: { value: select.option.id },
        });

        await person.fields.deleteOption({
          path: { id: select.field.id, optionId: select.option.id },
        });

        expect((await person.documents.get({ path: { id } })).values).toEqual([
          { fieldId: field.id, value: [first.id, second.id] },
        ]);
        const listed = (await person.fields.list()).items.find((one) => one.id === field.id);
        expect(listed).toMatchObject({
          documentCount: 1,
          options: [{ documentCount: 1 }, { documentCount: 1 }],
        });
      },
    },
  ],
};

const values: CheckGroup = {
  name: 'a document’s values',
  checks: [
    {
      name: 'save a number as sent, moving the document’s updated time only when it changes',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const field = await newField(person, 'number', 'Amount');
        const path = { id, fieldId: field.id };

        const set = await person.documents.setFieldValue({ path, body: { value: ' 01234.50 ' } });
        const again = await person.documents.setFieldValue({ path, body: { value: '1234.50' } });
        const refused = await refusalOf(
          person.documents.setFieldValue({ path, body: { value: '12.34567' } }),
        );

        expect(set.values).toEqual([{ fieldId: field.id, value: '1234.50' }]);
        expect(again.updatedAt).toBe(set.updatedAt);
        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['value', 'Use at most 4 decimal places.']),
        );
      },
    },
    {
      name: 'refuse text longer than the shared limit, and clear a value with empty text',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const field = await newField(person, 'text');
        const path = { id, fieldId: field.id };
        await person.documents.setFieldValue({ path, body: { value: 'Acme' } });

        const refused = await refusalOf(
          person.documents.setFieldValue({
            path,
            body: { value: 'x'.repeat(textValueMaxLength + 1) },
          }),
        );
        const cleared = await person.documents.setFieldValue({ path, body: { value: '  ' } });

        expectProblem(
          refused,
          400,
          'validation_failed',
          fieldErrors(['value', `Must be at most ${String(textValueMaxLength)} characters.`]),
        );
        expect(cleared.values).toEqual([]);
      },
    },
    {
      name: 'send each option field to its own calls, and refuse an option the field doesn’t have',
      run: async ({ person }) => {
        const { id } = await upload(person, 'Invoice.txt');
        const multi = await fieldWithOption(person, 'multi_select');
        const select = await fieldWithOption(person, 'select');

        const whole = await refusalOf(
          person.documents.setFieldValue({
            path: { id, fieldId: multi.field.id },
            body: { value: multi.option.id },
          }),
        );
        const one = await refusalOf(
          person.documents.addFieldOption({
            path: { id, fieldId: select.field.id, optionId: select.option.id },
          }),
        );
        const other = await refusalOf(
          person.documents.setFieldValue({
            path: { id, fieldId: select.field.id },
            body: { value: multi.option.id },
          }),
        );

        expectProblem(whole, 400, 'use_option_calls');
        expectProblem(one, 400, 'use_field_call');
        expectProblem(other, 404, 'option_not_found');
      },
    },
    {
      name: 'keep a user field’s people, one unless it allows more, each of the organization',
      run: async (organization) => {
        const { person } = organization;
        const { id } = await upload(person, 'Invoice.txt');
        const field = await newField(person, 'user', 'Approver');
        const path = { id, fieldId: field.id };
        const ada = await addPerson(organization, 'admin');
        const max = await addPerson(organization, 'member');

        const set = await person.documents.setFieldValue({ path, body: { value: [ada.user.id] } });
        const two = await refusalOf(
          person.documents.setFieldValue({ path, body: { value: [ada.user.id, max.user.id] } }),
        );
        const stranger = await refusalOf(
          person.documents.setFieldValue({ path, body: { value: [crypto.randomUUID()] } }),
        );

        expect(set.values).toEqual([{ fieldId: field.id, value: [ada.user] }]);
        expectProblem(
          two,
          400,
          'validation_failed',
          fieldErrors(['value', 'This field takes only one user.']),
        );
        expectProblem(stranger, 404, 'user_not_found');
      },
    },
    {
      name: 'refuse a user field going back to one person while a document holds two',
      run: async (organization) => {
        const { person } = organization;
        const { id } = await upload(person, 'Invoice.txt');
        const field = await newField(person, 'user', 'Approver');
        await person.fields.update({ path: { id: field.id }, body: { allowMultiple: true } });
        const ada = await addPerson(organization, 'admin');
        const max = await addPerson(organization, 'member');
        await person.documents.setFieldValue({
          path: { id, fieldId: field.id },
          body: { value: [ada.user.id, max.user.id] },
        });

        const refused = await refusalOf(
          person.fields.update({ path: { id: field.id }, body: { allowMultiple: false } }),
        );

        expectProblem(refused, 409, 'field_has_multiple_people', { documentCount: 1 });
      },
    },
    {
      name: 'answer a value on a document a plugin can’t see as a missing document',
      pluginScopes: ['documents:write'],
      run: async (organization) => {
        const { person, plugin } = organization;
        const { id } = await upload(person, 'Salary.txt');
        const field = await newField(person, 'yes_no', 'Signed');
        await person.access.setDocumentLimited({
          path: { id },
          body: { limited: true, people: [] },
        });

        const refused = await refusalOf(
          plugin.documents.setFieldValue({
            path: { id, fieldId: field.id },
            body: { value: true },
          }),
        );

        expectProblem(refused, 404, 'document_not_found');
      },
    },
  ],
};

/** Documents of the check's own (under a tag of its own) with `amount` set as listed, none for `null`. */
async function amountsOn(person: PaperStack, amounts: readonly (string | null)[]) {
  const tag = await person.tags.create({ body: { name: unique('Batch') } });
  const field = await newField(person, 'number', 'Amount');
  const ids: string[] = [];
  for (const amount of amounts) {
    const { id } = await upload(person, 'Invoice.txt');
    await person.documents.addTag({ path: { id, tagId: tag.id } });
    if (amount !== null) {
      await person.documents.setFieldValue({
        path: { id, fieldId: field.id },
        body: { value: amount },
      });
    }
    ids.push(id);
  }
  return { tag, field, ids };
}

const fieldFilter: CheckGroup = {
  name: 'the documents list’s field filter',
  checks: [
    {
      name: 'list only the documents meeting every condition',
      run: async ({ person }) => {
        const { tag, field, ids } = await amountsOn(person, ['250', '20', null]);
        const listed = async (...conditions: string[]) =>
          (await person.documents.list({ query: { tag: [tag.id], field: conditions } })).items.map(
            (document) => document.id,
          );

        expect(await listed(`${field.id}:gt:100`)).toEqual([ids[0]]);
        expect(await listed(`${field.id}:between:10,100`)).toEqual([ids[1]]);
        expect(await listed(`${field.id}:empty`)).toEqual([ids[2]]);
        expect((await listed(`${field.id}:filled`)).toSorted()).toEqual(
          [ids[0], ids[1]].toSorted(),
        );
      },
    },
    {
      name: 'refuse an unknown field with 404 field_not_found, and a condition its type lacks with 400',
      run: async ({ person }) => {
        const field = await newField(person, 'text');
        const missing = crypto.randomUUID();

        const unknown = await refusalOf(
          person.documents.list({ query: { field: [`${missing}:empty`] } }),
        );
        const lacking = await refusalOf(
          person.documents.list({ query: { field: [`${field.id}:gt:5`] } }),
        );

        expectProblem(unknown, 404, 'field_not_found', { fieldIds: [missing] });
        expectProblem(
          lacking,
          400,
          'validation_failed',
          fieldErrors(['field', `${field.name}: A text field doesn't offer "gt".`]),
        );
      },
    },
  ],
};

export const fieldChecks: readonly CheckGroup[] = [fields, options, values, fieldFilter];
