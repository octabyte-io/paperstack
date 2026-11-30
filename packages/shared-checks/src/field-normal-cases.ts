// The normal cases of fields: the organization's fields and their options, and a document's value
// in one field. Each field is of the check's own, under a name no other check uses.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';

import { unique } from './check.js';
import { upload } from './files.js';
import type { NormalCase } from './normal-cases.js';

type FieldType = 'text' | 'number' | 'select' | 'multi_select' | 'user' | 'yes_no';

/** A new field of `type`, named after `name`. */
export const newField = (person: PaperStack, type: FieldType, name = 'Customer') =>
  person.fields.create({ body: { name: unique(name), type } });

/** A new field of `type` (a select or multi-select) with one option, and that option. */
export async function fieldWithOption(person: PaperStack, type: 'select' | 'multi_select') {
  const field = await newField(person, type, 'Status');
  const option = await person.fields.createOption({
    path: { id: field.id },
    body: { name: unique('Paid'), color: 'green' },
  });
  return { field, option };
}

export const fieldNormalCases: readonly NormalCase[] = [
  {
    operation: 'listFields',
    run: async ({ person }) => {
      await newField(person, 'text');
      return person.fields.list();
    },
  },
  { operation: 'createField', run: ({ person }) => newField(person, 'number', 'Amount') },
  {
    operation: 'updateField',
    run: async ({ person }) => {
      const { id } = await newField(person, 'text');
      return person.fields.update({ path: { id }, body: { name: unique('Client'), before: null } });
    },
  },
  {
    operation: 'deleteField',
    run: async ({ person }) => {
      const { id } = await newField(person, 'text');
      return person.fields.delete({ path: { id } });
    },
  },
  {
    operation: 'createFieldOption',
    run: async ({ person }) => (await fieldWithOption(person, 'select')).option,
  },
  {
    operation: 'updateFieldOption',
    run: async ({ person }) => {
      const { field, option } = await fieldWithOption(person, 'select');
      return person.fields.updateOption({
        path: { id: field.id, optionId: option.id },
        body: { color: 'pink' },
      });
    },
  },
  {
    operation: 'deleteFieldOption',
    run: async ({ person }) => {
      const { field, option } = await fieldWithOption(person, 'select');
      return person.fields.deleteOption({ path: { id: field.id, optionId: option.id } });
    },
  },
  {
    operation: 'setDocumentFieldValue',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const field = await newField(person, 'number', 'Amount');
      return person.documents.setFieldValue({
        path: { id, fieldId: field.id },
        body: { value: '1234.50' },
      });
    },
  },
  {
    operation: 'clearDocumentFieldValue',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const field = await newField(person, 'text');
      const path = { id, fieldId: field.id };
      await person.documents.setFieldValue({ path, body: { value: 'Acme' } });
      return person.documents.clearFieldValue({ path });
    },
  },
  {
    operation: 'addDocumentFieldOption',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const { field, option } = await fieldWithOption(person, 'multi_select');
      return person.documents.addFieldOption({
        path: { id, fieldId: field.id, optionId: option.id },
      });
    },
  },
  {
    operation: 'removeDocumentFieldOption',
    run: async ({ person }) => {
      const { id } = await upload(person, 'Invoice.txt');
      const { field, option } = await fieldWithOption(person, 'multi_select');
      const path = { id, fieldId: field.id, optionId: option.id };
      await person.documents.addFieldOption({ path });
      return person.documents.removeFieldOption({ path });
    },
  },
];
