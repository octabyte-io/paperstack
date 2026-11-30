import { describe, expect, it } from 'vitest';
import {
  type DocumentFilter,
  documentsQuery,
  filterAddress,
  readFilter,
  withoutCondition,
} from './filter-address';

const invoice = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const acme = '0190a1b2-c3d4-7e5f-8a9b-0000000000a2';
const vendor = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
const amount = '0190a1b2-c3d4-7e5f-8a9b-0000000000f2';
const reviewer = '0190a1b2-c3d4-7e5f-8a9b-0000000000f3';

/** The page query Next hands the page for `address`: each name once, or a list when repeated. */
function queryOf(address: string): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  for (const [name, value] of new URL(address, 'http://web.test').searchParams) {
    const last = query[name];
    query[name] = last === undefined ? value : [...(Array.isArray(last) ? last : [last]), value];
  }
  return query;
}

/** The filter written into an address and read back from it. */
const roundTrip = (filter: DocumentFilter) => readFilter(queryOf(filterAddress('/', filter)));

const fieldIds = (count: number) =>
  Array.from(
    { length: count },
    (_, n) => `0190a1b2-c3d4-7e5f-8a9b-0000000002${String(n).padStart(2, '0')}`,
  );

describe('reading and writing the filter in the page address', () => {
  it('keeps every condition word through a round trip', () => {
    const words = [
      ['is', 'Acme'],
      ['contains', 'acm'],
      ['lt', '10'],
      ['gt', '10'],
      ['between', '1000,5000'],
      ['on', '2026-10-31'],
      ['before', '2026-10-31'],
      ['after', '2026-10-31'],
      ['any', `${acme},${invoice}`],
      ['all', `${acme},${invoice}`],
      ['empty', undefined],
      ['filled', undefined],
    ] as const;

    for (const [condition, value] of words) {
      const filter = { tagIds: [], conditions: [{ fieldId: vendor, condition, value }] };
      expect(roundTrip(filter)).toEqual({ filter });
    }
  });

  it('writes field= beside tag= in the api shape, readable by hand', () => {
    expect(
      filterAddress('/folders/f1?document=d1', {
        tagIds: [invoice],
        conditions: [
          { fieldId: amount, condition: 'between', value: '1000,5000' },
          { fieldId: vendor, condition: 'empty', value: undefined },
        ],
      }),
    ).toBe(
      `/folders/f1?document=d1&tag=${invoice}&field=${amount}:between:1000,5000&field=${vendor}:empty`,
    );
  });

  it('keeps me, comma lists, and text with : and , (everything after the second colon)', () => {
    const filter: DocumentFilter = {
      tagIds: [acme],
      conditions: [
        { fieldId: reviewer, condition: 'any', value: `me,${acme}` },
        { fieldId: vendor, condition: 'is', value: 'Acme: North, South & 100% #1' },
      ],
    };

    expect(roundTrip(filter)).toEqual({ filter });
  });

  it('reads a condition typed by hand with an encoded or a plain colon', () => {
    expect(readFilter({ field: `${vendor.toUpperCase()}:contains:a:b` }).filter).toEqual({
      tagIds: [],
      conditions: [{ fieldId: vendor, condition: 'contains', value: 'a:b' }],
    });
  });

  it('never puts tz in the address, and never reads it as part of the filter', () => {
    const address = filterAddress('/?tz=Asia/Karachi&document=d1', {
      tagIds: [],
      conditions: [{ fieldId: vendor, condition: 'filled', value: undefined }],
    });

    expect(address).toBe(`/?document=d1&field=${vendor}:filled`);
    expect(readFilter({ tz: 'Asia/Karachi' })).toEqual({ filter: { tagIds: [], conditions: [] } });
  });

  it('drops ?tag= and ?field= for no filter, keeping the rest of the query', () => {
    expect(
      filterAddress(`/folders/f1?tag=${invoice}&field=${vendor}:filled&document=d1`, {
        tagIds: [],
        conditions: [],
      }),
    ).toBe('/folders/f1?document=d1');
  });

  it('leaves out the parts of a hand-edited address it cannot read, keeping the rest', () => {
    const { filter } = readFilter({
      tag: ['', invoice],
      field: [
        'nonsense',
        vendor,
        `${vendor}:sounds-like:acme`,
        'not-an-id:is:Acme',
        `${vendor}:is:`,
        `${vendor}:is:   `,
        `${vendor}:empty:something`,
        `${amount}:between:1000`,
        `${amount}:between:1000,`,
        `${reviewer}:any:me,,`,
        `${amount}:gt:10`,
        `${amount}:lt:20`,
        `${vendor}:filled:`,
      ],
    });

    expect(filter).toEqual({
      tagIds: [invoice],
      conditions: [
        { fieldId: amount, condition: 'gt', value: '10' },
        { fieldId: vendor, condition: 'filled', value: undefined },
      ],
    });
  });

  it('keeps tags, then field conditions in order up to 5 and 10 in all, and says the rest were left out', () => {
    const tags = Array.from({ length: 7 }, (_, n) => `t${String(n)}`);
    const fields = fieldIds(6).map((id) => `${id}:filled`);

    expect(readFilter({ tag: tags.slice(0, 2), field: fields })).toEqual({
      filter: {
        tagIds: tags.slice(0, 2),
        conditions: fieldIds(5).map((fieldId) => ({
          fieldId,
          condition: 'filled',
          value: undefined,
        })),
      },
      note: 'A filter can have at most 5 field conditions, and 10 tags and field conditions together, so the rest of this link was left out',
    });
    expect(readFilter({ tag: tags, field: fields }).filter.conditions).toHaveLength(3);
    expect(readFilter({ tag: tags, field: fields.slice(0, 3) }).note).toBeUndefined();
  });

  it('keeps the first 10 tags of a link with more, and says so as before', () => {
    const many = Array.from({ length: 12 }, (_, n) => `t${String(n)}`);

    expect(readFilter({ tag: many })).toEqual({
      filter: { tagIds: many.slice(0, 10), conditions: [] },
      note: 'A filter can have at most 10 tags, so only the first 10 in this link are used',
    });
  });

  it('reads tag ids in lower case, each once', () => {
    expect(readFilter({ tag: [invoice.toUpperCase(), invoice, acme] }).filter.tagIds).toEqual([
      invoice,
      acme,
    ]);
  });
});

describe('taking a condition out', () => {
  it('leaves the tags and the other conditions', () => {
    const kept = { fieldId: amount, condition: 'gt', value: '10' } as const;
    const gone = { fieldId: vendor, condition: 'filled', value: undefined } as const;

    expect(withoutCondition({ tagIds: [acme], conditions: [gone, kept] }, vendor)).toEqual({
      tagIds: [acme],
      conditions: [kept],
    });
  });
});

describe('documentsQuery', () => {
  const none = { tagIds: [], conditions: [] };
  const byVendor: DocumentFilter = {
    tagIds: [invoice],
    conditions: [{ fieldId: vendor, condition: 'is', value: 'Acme, Inc.' }],
  };

  it('asks for the documents in no folder at the top, and in the folder inside one', () => {
    expect(documentsQuery(undefined, none, 'UTC')).toEqual({ folder: 'top', tz: 'UTC' });
    expect(documentsQuery('f1', none, 'UTC')).toEqual({ folder: 'f1', tz: 'UTC' });
  });

  it('looks through the whole list at the top once anything is in the filter, through the folder inside one', () => {
    expect(documentsQuery(undefined, byVendor, 'Asia/Karachi')).toEqual({
      tag: [invoice],
      field: [`${vendor}:is:Acme, Inc.`],
      tz: 'Asia/Karachi',
    });
    expect(
      documentsQuery('f1', { tagIds: [], conditions: byVendor.conditions }, 'Asia/Karachi'),
    ).toEqual({ folder: 'f1', field: [`${vendor}:is:Acme, Inc.`], tz: 'Asia/Karachi' });
  });

  it('leaves tz out when the time zone is not known', () => {
    expect(documentsQuery('f1', { tagIds: [invoice], conditions: [] }, undefined)).toEqual({
      folder: 'f1',
      tag: [invoice],
    });
  });
});
