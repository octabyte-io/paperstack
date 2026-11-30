import { describe, expect, it } from 'vitest';
import type { FieldCondition } from './filter-address';
import { badIdsOf, droppedNote, withoutBadIds } from './filter-drop';

const invoice = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const draft = '0190a1b2-c3d4-7e5f-8a9b-0000000000a2';
const vendor = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
const department = '0190a1b2-c3d4-7e5f-8a9b-0000000000f2';
const reviewer = '0190a1b2-c3d4-7e5f-8a9b-0000000000f3';
const finance = '0190a1b2-c3d4-7e5f-8a9b-0000000000c1';
const legal = '0190a1b2-c3d4-7e5f-8a9b-0000000000c2';
const lina = '0190a1b2-c3d4-7e5f-8a9b-0000000000e1';

const vendorIsAcme: FieldCondition = { fieldId: vendor, condition: 'is', value: 'Acme' };
const departmentIs = (...ids: string[]): FieldCondition => ({
  fieldId: department,
  condition: 'any',
  value: ids.join(','),
});
const reviewerIs = (...ids: string[]): FieldCondition => ({
  fieldId: reviewer,
  condition: 'any',
  value: ids.join(','),
});

describe('badIdsOf', () => {
  it('reads each kind of 404 the documents list answers', () => {
    expect(badIdsOf(404, { code: 'tag_not_found', tagIds: [draft] })).toEqual({
      kind: 'tag',
      ids: [draft],
    });
    expect(badIdsOf(404, { code: 'field_not_found', fieldIds: [vendor] })).toEqual({
      kind: 'field',
      ids: [vendor],
    });
    expect(badIdsOf(404, { code: 'option_not_found', optionIds: [finance] })).toEqual({
      kind: 'option',
      ids: [finance],
    });
    expect(badIdsOf(404, { code: 'user_not_found', userIds: [lina] })).toEqual({
      kind: 'user',
      ids: [lina],
    });
  });

  it('is none for any other answer', () => {
    expect(badIdsOf(404, { code: 'folder_not_found' })).toBeUndefined();
    expect(badIdsOf(500, { code: 'field_not_found', fieldIds: [vendor] })).toBeUndefined();
    expect(badIdsOf(404, { code: 'option_not_found', fieldIds: [vendor] })).toBeUndefined();
    expect(badIdsOf(404, 'not json')).toBeUndefined();
  });
});

describe('withoutBadIds', () => {
  const filter = {
    tagIds: [invoice, draft],
    conditions: [vendorIsAcme, departmentIs(finance, legal), reviewerIs('me', lina)],
  };

  it('drops a deleted tag and keeps everything else', () => {
    expect(withoutBadIds(filter, { kind: 'tag', ids: [draft] })).toEqual({
      filter: { ...filter, tagIds: [invoice] },
      dropped: [{ kind: 'tag', id: draft }],
    });
  });

  it("drops a deleted field's whole condition", () => {
    expect(withoutBadIds(filter, { kind: 'field', ids: [vendor] })).toEqual({
      filter: { ...filter, conditions: [departmentIs(finance, legal), reviewerIs('me', lina)] },
      dropped: [{ kind: 'field', id: vendor }],
    });
  });

  it('drops a removed option from its condition, keeping the condition while another is left', () => {
    expect(withoutBadIds(filter, { kind: 'option', ids: [finance.toUpperCase()] })).toEqual({
      filter: {
        ...filter,
        conditions: [vendorIsAcme, departmentIs(legal), reviewerIs('me', lina)],
      },
      dropped: [{ kind: 'option', id: finance, fieldId: department }],
    });
  });

  it('drops the condition once its last option is removed', () => {
    expect(withoutBadIds(filter, { kind: 'option', ids: [finance, legal] }).filter).toEqual({
      ...filter,
      conditions: [vendorIsAcme, reviewerIs('me', lina)],
    });
  });

  it('drops an unknown user the same way', () => {
    expect(withoutBadIds(filter, { kind: 'user', ids: [lina] })).toEqual({
      filter: {
        ...filter,
        conditions: [vendorIsAcme, departmentIs(finance, legal), reviewerIs('me')],
      },
      dropped: [{ kind: 'user', id: lina, fieldId: reviewer }],
    });
    expect(
      withoutBadIds({ tagIds: [], conditions: [reviewerIs(lina)] }, { kind: 'user', ids: [lina] })
        .filter.conditions,
    ).toEqual([]);
  });

  it('drops nothing when the ids are not in the filter', () => {
    expect(withoutBadIds(filter, { kind: 'field', ids: [lina] })).toEqual({ filter, dropped: [] });
  });
});

describe('droppedNote', () => {
  const names = new Map([
    [draft, 'Draft'],
    [vendor, 'Vendor'],
    [department, 'Department'],
    [finance, 'Finance'],
    [legal, 'Legal'],
  ]);

  it('names a deleted field', () => {
    expect(droppedNote([{ kind: 'field', id: vendor }], names)).toBe(
      "The field 'Vendor' no longer exists",
    );
  });

  it('names a removed option and its field', () => {
    expect(droppedNote([{ kind: 'option', id: finance, fieldId: department }], names)).toBe(
      "The option 'Finance' was removed from Department",
    );
    expect(
      droppedNote(
        [
          { kind: 'option', id: finance, fieldId: department },
          { kind: 'option', id: legal, fieldId: department },
        ],
        names,
      ),
    ).toBe("The options 'Finance' and 'Legal' were removed from Department");
  });

  it('falls back to plain words when a name is no longer known', () => {
    const none = new Map<string, string>();
    expect(droppedNote([{ kind: 'field', id: vendor }], none)).toBe(
      'A field in this link no longer exists',
    );
    expect(droppedNote([{ kind: 'option', id: lina, fieldId: department }], names)).toBe(
      'An option in this link was removed from Department',
    );
    expect(droppedNote([{ kind: 'option', id: finance, fieldId: lina }], new Map())).toBe(
      'An option in this link was removed from its field',
    );
    expect(droppedNote([{ kind: 'user', id: lina, fieldId: reviewer }], names)).toBe(
      'A teammate in this link is no longer in this organization',
    );
    expect(
      droppedNote(
        [
          { kind: 'user', id: lina, fieldId: reviewer },
          { kind: 'user', id: invoice, fieldId: reviewer },
        ],
        names,
      ),
    ).toBe('2 teammates in this link are no longer in this organization');
  });

  it('names deleted tags as before', () => {
    expect(droppedNote([{ kind: 'tag', id: draft }], names)).toBe(
      "The tag 'Draft' no longer exists",
    );
    expect(droppedNote([{ kind: 'tag', id: invoice }], names)).toBe(
      'A tag in this link no longer exists',
    );
    expect(
      droppedNote(
        [
          { kind: 'tag', id: draft },
          { kind: 'tag', id: invoice },
        ],
        names,
      ),
    ).toBe('2 tags in this link no longer exist');
    expect(
      droppedNote(
        [
          { kind: 'tag', id: draft },
          { kind: 'tag', id: vendor },
        ],
        names,
      ),
    ).toBe("The tags 'Draft' and 'Vendor' no longer exist");
  });

  it('combines what each round dropped into one note', () => {
    expect(
      droppedNote(
        [
          { kind: 'field', id: vendor },
          { kind: 'option', id: finance, fieldId: department },
        ],
        names,
      ),
    ).toBe("The field 'Vendor' no longer exists; the option 'Finance' was removed from Department");
  });

  it('is none when nothing was dropped', () => {
    expect(droppedNote([], names)).toBeUndefined();
  });
});
