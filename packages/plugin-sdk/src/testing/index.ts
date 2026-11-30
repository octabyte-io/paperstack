// The Plugin SDK's `/testing` entry: helpers for a plugin's own tests, free of any test runner.
export {
  type CallMade,
  type Recorded,
  type ScreenPoint,
  type SectionPropsOptions,
  type SettingsSectionPropsOptions,
  sectionProps,
  type SetAnswer,
  type TestPerson,
  type TestSectionProps,
  type TestSettingsSectionProps,
} from './section-props.js';
export {
  createTestEnvironment,
  type ListActionOptions,
  type NewPerson,
  type PluginCallOptions,
  type PressOptions,
  type TestEnvironment,
  type TestEnvironmentOptions,
  type TestPlugin,
} from './test-environment.js';
export type { WhichVersion } from './in-memory/world.js';
export type { TestSettings } from './saved-settings.js';
export type { AnyEvent, FailedEvent } from './event-delivery.js';
export type { FailedJobItem, JobRunStartedHow, JobRunStatus, TestJobRun } from './job-runs.js';
export type { ApiCallMade, PluginLogLine, PluginState } from './plugin-under-test.js';
// The types the helpers above use, from the other entries.
export type {
  BareVersion,
  CallFacts,
  CallPerson,
  DocumentCallFacts,
  EventEntry,
  EventHandlers,
  EventName,
  EventOf,
  HandlerContext,
  JobContext,
  JobItems,
  JobRunFacts,
  JobStarter,
  JobStartOptions,
  JsonValue,
  Plugin,
  PluginCallCode,
  PluginCalls,
  PluginContext,
  PluginDatabase,
  PluginHook,
  PluginJobCode,
  PluginJobs,
  PluginLog,
  PluginSettings,
  PluginSettingValue,
  SentEvents,
  SentVersion,
  SettingsCallFacts,
  SettingsShape,
} from '../plugin.js';
export type { sentEvents } from '../manifest/sent-events.gen.js';
export type { Action, actions, Role } from '../roles.js';
export type {
  CallAnswered,
  CallFailed,
  CallOutcome,
  SectionDocument,
  SectionPerson,
  SectionProps,
} from '../ui/section-props.js';
