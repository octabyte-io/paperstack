import type { ComponentType } from 'react';

import type { SectionProps, SettingsSectionProps } from './section-props.js';

/** A plugin section: a React component drawn from the props PaperStack gives it. */
export type Section = ComponentType<SectionProps>;

/** A plugin's settings section: a React component drawn with no document. */
export type SettingsSection = ComponentType<SettingsSectionProps>;

/**
 * What a plugin UI file exports: each section, tab and settings section under the `key` its
 * manifest entry gives. A tab gets the same props as a section.
 */
export interface PluginUIFile {
  readonly sections?: Readonly<Record<string, Section>>;
  readonly tabs?: Readonly<Record<string, Section>>;
  readonly settingsSections?: Readonly<Record<string, SettingsSection>>;
}

/**
 * Says what a plugin UI file draws; it is the file's default export. It returns the very object it
 * is given and draws nothing while the file loads, so a copy a bundler slipped in still works.
 */
export function defineUI<const U extends PluginUIFile>(ui: U): U {
  return ui;
}
