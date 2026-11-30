import { describe, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import type {
  PluginButton,
  PluginCommand,
  PluginFact,
  PluginJob,
  PluginListAction,
  PluginSection,
  PluginSetting,
  PluginUI,
} from './index.js';
import { commandSchema, jobSchema } from './plugin-jobs.js';
import { settingSchema } from './plugin-settings.js';
import {
  buttonSchema,
  factSchema,
  listActionSchema,
  pluginUISchema,
  sectionSchema,
} from './plugin-ui.js';

// The manifest types are plain types of their own, so the promised surface never shows how the
// check is built (a Zod upgrade breaks nothing); each is exactly what its part of the check reads.

describe('the manifest types', () => {
  it('are exactly what the check reads', () => {
    expectTypeOf<z.output<typeof buttonSchema>>().toEqualTypeOf<PluginButton>();
    expectTypeOf<z.output<typeof sectionSchema>>().toEqualTypeOf<PluginSection>();
    expectTypeOf<z.output<typeof factSchema>>().toEqualTypeOf<PluginFact>();
    expectTypeOf<z.output<typeof listActionSchema>>().toEqualTypeOf<PluginListAction>();
    expectTypeOf<z.output<typeof pluginUISchema>>().toEqualTypeOf<PluginUI>();
    expectTypeOf<z.output<typeof jobSchema>>().toEqualTypeOf<PluginJob>();
    expectTypeOf<z.output<typeof commandSchema>>().toEqualTypeOf<PluginCommand>();
    expectTypeOf<z.output<typeof settingSchema>>().toEqualTypeOf<PluginSetting>();
  });
});
