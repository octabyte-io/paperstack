// The fact-line rule read on its own: the api's plugin facts tests and the shared call checks prove
// it against a real api and the plugin SDK's test environment.
import { describe, expect, it } from 'vitest';

import { factLinesOf } from './index.js';

const lines = [
  { key: 'tagged', call: 'facts' },
  { key: 'size', call: 'facts' },
  { key: 'other', call: 'elsewhere' },
];

describe('factLinesOf', () => {
  it('judges only the lines naming the call, each on its own', () => {
    expect(factLinesOf(lines, 'facts', { tagged: 'PDF', size: null })).toEqual({
      tagged: { value: 'PDF' },
      size: { value: null },
    });
  });

  it('says why a line fails: too long, not one line, not text, or missing', () => {
    expect(factLinesOf(lines, 'facts', { tagged: 'x'.repeat(201), size: 'a\nb' })).toEqual({
      tagged: { failed: true, why: 'Must be at most 200 characters.' },
      size: { failed: true, why: 'Must be one line of text.' },
    });
    expect(factLinesOf(lines, 'facts', { tagged: 5 })).toEqual({
      tagged: { failed: true, why: 'Must be text or null.' },
      size: { failed: true, why: 'The answer has no value for this line.' },
    });
  });

  it('counts characters, not code units, and fails every line of an answer that isn’t an object', () => {
    expect(factLinesOf(lines, 'facts', { tagged: '📄'.repeat(200), size: null })?.tagged).toEqual({
      value: '📄'.repeat(200),
    });
    expect(factLinesOf(lines, 'facts', ['PDF'])).toEqual({
      tagged: {
        failed: true,
        why: 'The call’s answer must be an object from line keys to text or null.',
      },
      size: {
        failed: true,
        why: 'The call’s answer must be an object from line keys to text or null.',
      },
    });
  });

  it('answers nothing for a call no line names', () => {
    expect(factLinesOf(lines, 'greet', { tagged: 'PDF' })).toBeUndefined();
  });
});
