import { describe, expect, it } from 'vitest';
import { isUuid } from './uuid';

const invoice = '0199a3b2-7c1e-7f00-8a00-000000000042';

describe('whether an id from an address is worth asking the api about', () => {
  it('takes a uuid, in either case', () => {
    expect(isUuid(invoice)).toBe(true);
    expect(isUuid(invoice.toUpperCase())).toBe(true);
  });

  it('turns down anything else, so it never reaches the api’s path', () => {
    for (const odd of ['', 'd1', '..', `${invoice}/download`, `${invoice}?x=1`, 'Invoice 1042']) {
      expect(isUuid(odd)).toBe(false);
    }
  });
});
