// The SDK's `/manifest` entry: the manifest rules PaperStack checks every plugin folder with.
export { checkManifest, type ManifestCheck, type PluginManifest } from './check-manifest.js';
export type { DeprecatedParts, DeprecationMark } from './deprecated-parts.js';
export type { SentEventVersions, SentVersions } from './event-entries.js';
export type { PluginCall } from './plugin-calls.js';
export type { PluginCommand, PluginJob } from './plugin-jobs.js';
export {
  type ExtensionPoint,
  extensionPoints,
  type PluginButton,
  type PluginFact,
  type PluginIcon,
  pluginIcons,
  type PluginListAction,
  type PluginSection,
  type PluginUI,
} from './plugin-ui.js';
export { nameLength, namePattern } from './rules.js';
export type { PluginSetting } from './plugin-settings.js';
export type { Scope, scopes } from './scopes.js';
export type { sentEvents } from './sent-events.gen.js';
export type { BareVersion, EventEntry, EventName, SentEvents, SentVersion } from '../plugin.js';
export { type PaperStackFit, type PaperStackMisfit, paperstackFit } from './paperstack-fit.js';
export { type Action, actions, type Role } from '../roles.js';
