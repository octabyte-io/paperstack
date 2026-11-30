import { describe, expect, it } from 'vitest';

import { defineUI } from './index.js';

describe('defineUI', () => {
  it('returns the very object it was given, so a copy a bundler slipped in still works', () => {
    const ui = { sections: { reason: () => null } };

    expect(defineUI(ui)).toBe(ui);
  });

  it('draws no section while the file loads', () => {
    const drawn: string[] = [];
    const reason = () => {
      drawn.push('reason');
      return null;
    };

    defineUI({ sections: { reason } });

    expect(drawn).toEqual([]);
  });
});
