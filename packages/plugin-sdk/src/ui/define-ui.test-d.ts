import type { ComponentType } from 'react';
import { describe, expectTypeOf, it } from 'vitest';

import type { HandlerContext } from '../plugin.js';
import { defineUI, type SectionProps, type SettingsSectionProps } from './index.js';

// What a plugin UI file may export: sections, tabs and settings sections, each under its key.

declare const Reason: ComponentType<SectionProps>;
declare const History: ComponentType<SectionProps>;
declare const Rules: ComponentType<SettingsSectionProps>;

describe('defineUI', () => {
  it('takes document page sections, tabs and settings sections under their keys', () => {
    const ui = defineUI({
      sections: { reason: Reason },
      tabs: { history: History },
      settingsSections: { rules: Rules },
    });

    expectTypeOf(ui.tabs.history).toEqualTypeOf(History);
    expectTypeOf(ui.settingsSections.rules).toEqualTypeOf(Rules);
  });

  it('gives a settings section every section prop but the document', () => {
    expectTypeOf<keyof SettingsSectionProps>().toEqualTypeOf<
      Exclude<keyof SectionProps, 'document'>
    >();
  });

  it('gives every section the same typed api client a plugin’s server code gets', () => {
    expectTypeOf<SectionProps['api']>().toEqualTypeOf<HandlerContext['api']>();
    expectTypeOf<SettingsSectionProps['api']>().toEqualTypeOf<HandlerContext['api']>();
  });

  it('refuses a settings section that wants a document, and an unknown place', () => {
    // @ts-expect-error A settings section is about no one document.
    defineUI({ settingsSections: { rules: History } });
    // @ts-expect-error Fact lines are drawn by PaperStack, so a UI file has no place for them.
    defineUI({ facts: { said: Reason } });
  });
});
