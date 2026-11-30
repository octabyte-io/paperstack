import { describe, expect, it } from 'vitest';
import { documentCountLabel, editorKey, tidyName } from './named-items';

describe('the editing row', () => {
  it('saves on Enter and cancels on Esc, and ignores other keys', () => {
    expect(['Enter', 'Escape', 'a', 'Tab'].map(editorKey)).toEqual([
      'save',
      'cancel',
      undefined,
      undefined,
    ]);
  });
});

describe('tidying a name as the api saves it', () => {
  it('trims spaces at both ends and squeezes every run inside to one', () => {
    expect(tidyName(' \t Paid \n  invoice  ')).toBe('Paid invoice');
    expect(tidyName('   ')).toBe('');
  });
});

describe('the document count', () => {
  it.each([
    [0, 'No documents'],
    [1, '1 document'],
    [12, '12 documents'],
  ])('words %i as %j', (count, label) => {
    expect(documentCountLabel(count)).toBe(label);
  });
});
