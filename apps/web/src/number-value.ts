// A copy of the api's number rules, for quick messages while typing (the api stays the judge), plus
// how a number is typed and shown: with commas between thousands and a dot for decimals. Numbers
// stay text throughout and never go through a float, so `1234.50` keeps its two decimals.

/** What a number box's text gives: the plain decimal text to save (`null` clears), or why not. */
type ReadNumber = { value: string | null } | { problem: string };

/** Most decimal places a number value keeps. */
const decimalsMax = 4;

/** The largest number value, as plain text; the smallest is its negative. */
const numberValueMax = '99999999999.9999';

/** Most digits before the decimal point, as in the largest number value. */
const wholeDigitsMax = numberValueMax.indexOf('.');

const notNumberText = 'Must be a number.';
const decimalCommaText = 'Use a dot for decimals, like 12.5';

/** Commas between the thousands of a whole number's digits, e.g. `1234567` to `1,234,567`. */
const groupThousands = (digits: string) => digits.replace(/\B(?=(?:\d{3})+$)/gu, ',');

/**
 * A comma used like a decimal point: one comma not followed by exactly three digits (then the dot
 * or the end), or any comma after the dot.
 */
function looksLikeDecimalComma(text: string): boolean {
  const dot = text.indexOf('.');
  if (dot >= 0 && text.lastIndexOf(',') > dot) return true;
  return text.split(',').length === 2 && !/,\d{3}(?:\.|$)/u.test(text);
}

/**
 * Reads a typed number: trimmed, empty clears; digits with commas only between thousands, one dot
 * for decimals and an optional leading minus, turned into plain decimal text (`1,234.50` to
 * `1234.50`, `.5` to `0.5`, `007` to `7`, `-0` to `0`). Refused with the api's own messages.
 */
export function readNumber(typed: string): ReadNumber {
  const text = typed.trim();
  if (text === '') return { value: null };
  if (/[^\d.,-]/u.test(text)) return { problem: notNumberText };
  if (looksLikeDecimalComma(text)) return { problem: decimalCommaText };
  const parts = /^(-?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d+))?$/u.exec(text);
  const [, minus = '', grouped = '', decimals] = parts ?? [];
  if (!parts || (grouped === '' && decimals === undefined)) return { problem: notNumberText };
  if (decimals !== undefined && decimals.length > decimalsMax) {
    return { problem: `Use at most ${String(decimalsMax)} decimal places.` };
  }
  const whole = grouped.replaceAll(',', '').replace(/^0+/u, '') || '0';
  if (whole.length > wholeDigitsMax) {
    const max = showNumber(numberValueMax);
    return { problem: `Must be between -${max} and ${max}.` };
  }
  const zero = /^0*$/u.test(`${whole}${decimals ?? ''}`);
  return { value: `${zero ? '' : minus}${whole}${decimals === undefined ? '' : `.${decimals}`}` };
}

/**
 * Shows a saved number: commas between thousands and the decimals kept as saved (`1234.50` to
 * `1,234.50`, `-1234.5` to `-1,234.5`). The same for everyone, whatever their language.
 */
export function showNumber(value: string): string {
  const parts = /^(-?)(\d+)(\.\d+)?$/u.exec(value);
  if (!parts) return value;
  const [, minus = '', whole = '', decimals = ''] = parts;
  return `${minus}${groupThousands(whole)}${decimals}`;
}
