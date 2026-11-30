import { describe, expect, it } from 'vitest';

import { definePlugin } from './index.js';

describe('definePlugin', () => {
  it('returns the very object it was given, so a bundled copy of the SDK still works', () => {
    const plugin = {
      onInstall: async () => {},
      onEnable: async () => {},
      events: {},
    };

    expect(definePlugin(plugin)).toBe(plugin);
  });

  it('takes a plugin with no parts at all', () => {
    const plugin = {};

    expect(definePlugin(plugin)).toBe(plugin);
  });
});
