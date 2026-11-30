// The Plugin SDK's `/ui` entry: what a plugin UI file draws its plugin sections with. In the page
// the build setting (`paperstack build`'s) maps this entry to PaperStack's own copy.
export { defineUI, type PluginUIFile, type Section, type SettingsSection } from './define-ui.js';
export type {
  BridgeFailureCode,
  CallAnswered,
  CallFailed,
  CallOutcome,
  SectionDocument,
  SectionPerson,
  SectionProps,
  SettingsSectionProps,
} from './section-props.js';
export type { Action, actions, Role } from '../roles.js';
export type { JsonValue } from '../plugin.js';
export * from './components.js';
