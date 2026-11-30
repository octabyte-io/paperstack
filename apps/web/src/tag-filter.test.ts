import { describe, expect, it } from 'vitest';
import { filterAfterChoosing, withoutFilterTag } from './tag-filter';

const invoice = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const acme = '0190a1b2-c3d4-7e5f-8a9b-0000000000a2';

describe('changing the chosen tags', () => {
  it('adds a tag at the end', () => {
    expect(filterAfterChoosing([invoice], acme)).toEqual({
      kind: 'changed',
      tagIds: [invoice, acme],
    });
  });

  it('leaves the filter as it is for a tag already in it', () => {
    expect(filterAfterChoosing([invoice, acme], invoice)).toEqual({ kind: 'same' });
  });

  it('adds no 11th tag, saying a filter can have at most 10', () => {
    const ten = Array.from({ length: 10 }, (_, n) => `t${String(n)}`);

    expect(filterAfterChoosing(ten, acme)).toEqual({
      kind: 'full',
      note: 'A filter can have at most 10 tags',
    });
  });

  it('adds no tag once tags and field conditions together make 10, saying so', () => {
    const five = Array.from({ length: 5 }, (_, n) => `t${String(n)}`);

    expect(filterAfterChoosing(five, acme, 5)).toEqual({
      kind: 'full',
      note: 'A filter can have at most 10 tags and field conditions together',
    });
    expect(filterAfterChoosing(five, acme, 4)).toEqual({
      kind: 'changed',
      tagIds: [...five, acme],
    });
  });

  it('takes a tag out', () => {
    expect(withoutFilterTag([invoice, acme], invoice)).toEqual([acme]);
  });
});
