import { describe, expect, it } from 'vitest';
import { readNumber, showNumber } from './number-value';

const rangeText = 'Must be between -99,999,999,999.9999 and 99,999,999,999.9999.';

describe('reading a typed number', () => {
  it.each([
    ['1,234.50', '1234.50'],
    ['  1234.50 ', '1234.50'],
    ['1,234,567', '1234567'],
    ['-1,234.5', '-1234.5'],
    ['.5', '0.5'],
    ['-.5', '-0.5'],
    ['007', '7'],
    ['00.5', '0.5'],
    ['-0', '0'],
    ['-0.00', '0.00'],
    ['0.1234', '0.1234'],
    ['99,999,999,999.9999', '99999999999.9999'],
    ['-99999999999.9999', '-99999999999.9999'],
  ])('reads %j as %j', (typed, value) => {
    expect(readNumber(typed)).toEqual({ value });
  });

  it('reads an empty box as clearing', () => {
    expect(readNumber('   ')).toEqual({ value: null });
  });

  it.each([
    ['12,5', 'Use a dot for decimals, like 12.5'],
    ['1,23', 'Use a dot for decimals, like 12.5'],
    ['1.234,50', 'Use a dot for decimals, like 12.5'],
    ['12abc', 'Must be a number.'],
    ['twelve', 'Must be a number.'],
    ['+12', 'Must be a number.'],
    ['1e5', 'Must be a number.'],
    ['1 234', 'Must be a number.'],
    ['12,34,567', 'Must be a number.'],
    ['1.2.3', 'Must be a number.'],
    ['5.', 'Must be a number.'],
    ['-', 'Must be a number.'],
    ['0.12345', 'Use at most 4 decimal places.'],
    ['100,000,000,000', rangeText],
    ['-100000000000', rangeText],
  ])('refuses %j: %s', (typed, problem) => {
    expect(readNumber(typed)).toEqual({ problem });
  });
});

describe('showing a number', () => {
  it.each([
    ['1234.50', '1,234.50'],
    ['3', '3'],
    ['-1234.5', '-1,234.5'],
    ['999', '999'],
    ['1000', '1,000'],
    ['0.1234', '0.1234'],
    ['99999999999.9999', '99,999,999,999.9999'],
  ])('shows %j as %j', (value, shown) => {
    expect(showNumber(value)).toBe(shown);
  });
});
