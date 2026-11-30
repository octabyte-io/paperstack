import { describe, expectTypeOf, it } from 'vitest';

import type {
  Action,
  PluginButton,
  PluginCall,
  PluginFact,
  PluginListAction,
  PluginManifest,
  PluginSection,
} from './index.js';

// The manifest types follow the check: what it fills in is always there.

type UI = NonNullable<PluginManifest['ui']>;

describe('the manifest types', () => {
  it('give the ui block a list for each extension point', () => {
    expectTypeOf<UI['tabs']>().toEqualTypeOf<PluginSection[] | undefined>();
    expectTypeOf<UI['facts']>().toEqualTypeOf<PluginFact[] | undefined>();
    expectTypeOf<UI['listActions']>().toEqualTypeOf<PluginListAction[] | undefined>();
    expectTypeOf<UI['rowMenu']>().toEqualTypeOf<PluginButton[] | undefined>();
    expectTypeOf<UI['settingsSections']>().toEqualTypeOf<PluginSection[] | undefined>();
  });

  it('always give a list action the action it needs, and a call where it runs', () => {
    expectTypeOf<PluginListAction['needs']>().toEqualTypeOf<Action>();
    expectTypeOf<PluginListAction['job']>().toEqualTypeOf<string>();
    expectTypeOf<PluginFact['call']>().toEqualTypeOf<string>();
    expectTypeOf<PluginCall['where']>().toEqualTypeOf<'document' | 'settings'>();
  });
});
