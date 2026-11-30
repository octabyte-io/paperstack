import { expect } from 'vitest';
import { valueCalls } from './fields.js';
import type { Call } from './walk-calls.js';

// The recording walk's calls of the field endpoints whose knock-on changes it checks in full.

/**
 * A delete of a select field with 3 options: one `field.deleted` event, and one `option.deleted`
 * per option naming the field, each saved next to its own entry, started by the field delete's.
 */
export const fieldDeleteWithOptions: Call = {
  prepare: async (harness) => {
    const calls = valueCalls(harness);
    const id = await calls.addField('Status', 'select');
    for (const name of ['Paid', 'Filed', 'Late']) await calls.addOption(id, name);
    return { id };
  },
  saved: async (harness, { id }) => {
    const rows = await harness.sql(
      `select e.name, e.version, e.subject_kind, e.data, a.activity,
              (select c.activity from audit_entries c where c.id = a.caused_by) as caused_by
       from events e join audit_entries a on a.id = e.audit_entry_id
       order by e.name`,
    );
    const option = {
      name: 'option.deleted',
      version: 1,
      subject_kind: 'option',
      data: { fieldId: id },
      activity: 'option.deleted',
      caused_by: 'field.deleted',
    };
    expect(rows).toEqual([
      {
        name: 'field.deleted',
        version: 1,
        subject_kind: 'field',
        data: {},
        activity: 'field.deleted',
        caused_by: null,
      },
      option,
      option,
      option,
    ]);
  },
};
