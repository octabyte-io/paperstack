import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { paths } from './lib/api/schema.gen';
import {
  createField,
  fieldPreviewName,
  fieldTypeChoices,
  fieldTypeLabel,
  newFieldOffNote,
  saveFieldOutcome,
  withCreatedField,
} from './field-list';

const field = (id: string, name: string, type: 'text' | 'number' = 'text') => ({
  id,
  name,
  type,
  documentCount: 0,
});

describe('the type switch', () => {
  it('offers every type, in order', () => {
    expect(fieldTypeChoices).toEqual([
      { type: 'text', label: 'Text' },
      { type: 'number', label: 'Number' },
      { type: 'user', label: 'User' },
      { type: 'select', label: 'Select' },
      { type: 'multi_select', label: 'Multi-select' },
      { type: 'date', label: 'Date' },
      { type: 'date_time', label: 'Date and time' },
      { type: 'yes_no', label: 'Yes/no' },
      { type: 'link', label: 'Link' },
    ]);
  });

  it('names each type a field can have', () => {
    expect([
      fieldTypeLabel('text'),
      fieldTypeLabel('number'),
      fieldTypeLabel('user'),
      fieldTypeLabel('multi_select'),
      fieldTypeLabel('date'),
      fieldTypeLabel('date_time'),
      fieldTypeLabel('yes_no'),
    ]).toEqual(['Text', 'Number', 'User', 'Multi-select', 'Date', 'Date and time', 'Yes/no']);
  });
});

describe('the live preview', () => {
  it('shows the name as it will be saved, or a stand-in while the box is blank', () => {
    expect(fieldPreviewName('  Invoice   Number ')).toBe('Invoice Number');
    expect(fieldPreviewName('   ')).toBe('Field name');
  });
});

describe('"New field" at the cap', () => {
  it('stays on below 100 fields and turns off at 100 with a note', () => {
    expect(newFieldOffNote(99)).toBeUndefined();
    expect(newFieldOffNote(100)).toBe(
      'Your organization has the most fields allowed (100). Delete one to add another.',
    );
  });
});

describe('saving a new field', () => {
  it('answers the field as created', () => {
    const saved = field('f1', 'Amount', 'number');

    expect(saveFieldOutcome(201, saved)).toEqual({ kind: 'saved', field: saved });
  });

  it.each([
    [
      'a taken name',
      409,
      {
        code: 'field_name_taken',
        detail: "A field named 'Amount' already exists.",
        field: field('f1', 'Amount', 'number'),
      },
      "A field named 'Amount' already exists.",
    ],
    [
      'the 100-field cap',
      409,
      { code: 'too_many_fields', detail: 'An organization can have at most 100 fields.' },
      'An organization can have at most 100 fields.',
    ],
    [
      'a bad name',
      400,
      {
        code: 'validation_failed',
        detail: 'One field needs fixing.',
        errors: [{ field: 'name', message: "Field name can't be empty." }],
      },
      "Field name can't be empty.",
    ],
    [
      'a refused role',
      403,
      { code: 'not_allowed', detail: "Your role doesn't allow this." },
      "Your role doesn't allow this.",
    ],
    [
      'no answer',
      0,
      undefined,
      "PaperStack's server had a problem or didn't answer. Try again in a moment.",
    ],
  ])('says %s in the row', (_, status, body, note) => {
    expect(saveFieldOutcome(status, body)).toEqual({ kind: 'refused', note });
  });

  it('sends the tidied name and the type, and answers the outcome', async () => {
    const sent: unknown[] = [];
    const client = createClient<paths>({
      baseUrl: 'http://api.test',
      fetch: async (request: Request) => {
        sent.push(await request.json());
        return Response.json(field('f9', 'Invoice Number'), { status: 201 });
      },
    });

    const outcome = await createField('  Invoice   Number ', 'text', false, client);

    expect(sent).toEqual([{ name: 'Invoice Number', type: 'text' }]);
    expect(outcome).toEqual({ kind: 'saved', field: field('f9', 'Invoice Number') });
  });

  it('puts a new field at the end of the list', () => {
    const shown = [field('f1', 'Amount'), field('f2', 'Vendor')];

    expect(withCreatedField(shown, field('f3', 'Notes')).map(({ id }) => id)).toEqual([
      'f1',
      'f2',
      'f3',
    ]);
  });
});
