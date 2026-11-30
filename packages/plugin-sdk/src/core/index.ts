// The SDK's `/core` entry: the manifest rules only PaperStack's own api and web app read, beside
// what `/manifest` promises. It is in the workspace's `exports` only: the published package.json
// leaves it out (`publishConfig.exports`), so no plugin can import it, it gets no API report and
// it may change in any release (ADR 0158).
export { readEventEntry } from '../manifest/event-entries.js';
export { scopesHear } from '../manifest/plugin-events.js';
export { callLevels } from '../manifest/plugin-calls.js';
export { levelOfNeeds } from '../manifest/plugin-ui.js';
export {
  checkSettingsSave,
  hasDefault,
  isRequired,
  keepsSavedValue,
  runValueOf,
  type SettingProblem,
  type SettingsSaveCheck,
  settingValueSchema,
} from '../manifest/setting-values.js';
export { misfitLine, misfitWhy, versionMeets } from '../manifest/paperstack-fit.js';
export { roleHolds } from '../roles.js';
