import { z } from 'zod';
import { type Scope, type ScopeReach, scopeReach } from '@/access-tokens';
import { Problem, troubleText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import { needsApproval, type Plugin, type PluginList } from '@/plugin-list';

// The steps an Owner or Admin takes with a plugin on Settings → Plugins (install, turn on, approve
// a newer version's scopes, turn off, uninstall), which a plugin's state allows, and what came of each. The api has the last word:
// a step it refuses is answered with its reason, and the list stays as it was.

/** One step a plugin's ⋯ menu may offer. */
export type PluginStep = 'install' | 'enable' | 'approve' | 'disable' | 'uninstall';

/**
 * The steps `plugin`'s state allows, in menu order: Install only for an available plugin (never one
 * that doesn't fit or can't be read), Turn off for one that is on (even held off), after approving
 * the new scopes for one that needs approval, and for one that is off, Uninstall, plus Turn on when it can run here (a held-off plugin is never turned on).
 */
export function pluginSteps(plugin: Plugin): PluginStep[] {
  if (plugin.installed === null) return plugin.state === 'available' ? ['install'] : [];
  if (plugin.installed.enabled) return needsApproval(plugin) ? ['approve', 'disable'] : ['disable'];
  return plugin.state === 'installed' ? ['enable', 'uninstall'] : ['uninstall'];
}

/** A step a plugin's next-step button offers: the one that moves it towards running, or off. */
export type NextStep = Extract<PluginStep, 'install' | 'enable' | 'disable'>;

/**
 * The step `plugin`'s next-step button takes: Install when it isn't installed, Turn on when it is
 * installed and off, Turn off when it is on; none when its state allows none of them (a plugin
 * that doesn't fit, say). Uninstall is never one: it stays in the ⋯ menu.
 */
export const nextStep = (plugin: Plugin): NextStep | undefined =>
  pluginSteps(plugin).find(
    (step): step is NextStep => step === 'install' || step === 'enable' || step === 'disable',
  );

/**
 * `scopes` grouped by how far they reach, as the approval pop-up shows them: what it can see,
 * what it can change, what can't be undone, leaving out empty groups; each keeps `scopes`' order.
 */
export function scopeGroups(scopes: readonly Scope[]): { reach: ScopeReach; scopes: Scope[] }[] {
  return (['see', 'change', 'undone'] as const)
    .map((reach) => ({ reach, scopes: scopes.filter((scope) => scopeReach(scope) === reach) }))
    .filter((group) => group.scopes.length > 0);
}

/** A plugin an api answer names, by its name and the name it shows. */
const NamedPlugin = z.object({ name: z.string(), displayName: z.string() });

/**
 * The api's answers about plugins that need others, each naming them: turning on refused while
 * plugins it needs aren't running (`plugin_needs_plugins`, in `needs`), the warning that turning
 * off holds off the running plugins that need it (`plugin_is_needed`), and uninstalling refused
 * while installed plugins need it (`plugin_has_dependents`), both in `dependents`.
 */
const NeedsAnswerBody = z.union([
  z.object({
    code: z.literal('plugin_needs_plugins'),
    detail: z.string(),
    needs: z.array(NamedPlugin),
  }),
  z.object({
    code: z.enum(['plugin_is_needed', 'plugin_has_dependents']),
    detail: z.string(),
    dependents: z.array(NamedPlugin),
  }),
]);

/**
 * One of the api's answers about plugins that need others: its code, its `detail` sentence (shown
 * word for word) and the plugins it names, in its order.
 */
export interface NeedsAnswer {
  code: 'plugin_needs_plugins' | 'plugin_is_needed' | 'plugin_has_dependents';
  detail: string;
  plugins: { name: string; displayName: string }[];
}

/**
 * What came of a step: the plugin as it now is (with a warning when it was turned off but its
 * clean-up step failed), uninstalled, or refused with the reason to show in the pop-up; refused
 * because required settings are empty (`409 plugin_needs_settings`), with their keys; refused
 * naming plugins that need it or that it needs (`needs`).
 */
export type StepOutcome =
  | { kind: 'done'; plugin: Plugin; warning: string | null }
  | { kind: 'uninstalled' }
  | { kind: 'failed'; problem: string; needsSettings?: string[]; needs?: NeedsAnswer };

/** The statuses whose problem says in words why the step didn't happen. */
const worded = new Set([403, 404, 409, 422, 503]);

/** The keys a `409 plugin_needs_settings` names. */
const NeedsSettings = z.object({
  code: z.literal('plugin_needs_settings'),
  settings: z.array(z.string()),
});

function failed(status: number, body: unknown): StepOutcome {
  const problem = Problem.safeParse(body).data;
  const settings = NeedsSettings.safeParse(body).data;
  const needs = NeedsAnswerBody.safeParse(body).data;
  return {
    kind: 'failed',
    problem: problem && worded.has(status) ? problem.detail : troubleText(body),
    ...(settings && { needsSettings: settings.settings }),
    ...(needs && {
      needs: {
        code: needs.code,
        detail: needs.detail,
        plugins: ('needs' in needs ? needs.needs : needs.dependents).map(
          ({ name, displayName }) => ({ name, displayName }),
        ),
      },
    }),
  };
}

/** One call to the api, answered with its data or error; a call that got no answer throws. */
type Answer<Data> = Promise<{ data?: Data; error?: unknown; response: Response }>;

async function answered<Data>(
  call: Answer<Data>,
  toOutcome: (data: Data | undefined, status: number) => StepOutcome | undefined,
): Promise<StepOutcome> {
  try {
    const { data, error, response } = await call;
    return toOutcome(data, response.status) ?? failed(response.status, error);
  } catch {
    return failed(0, undefined);
  }
}

/** What uninstalling a plugin does with its own data: keeps it, or deletes it for good. */
export type DataChoice = 'keep' | 'delete';

/** How a step is taken, beyond the step itself. */
export interface StepChoices {
  /** The scopes turning on, or approving a newer version's scopes, approves. */
  approvedScopes?: Scope[];
  /** What uninstalling does with the plugin's data. */
  data?: DataChoice;
  /** Whether turning off goes ahead though running plugins need it, holding them off. */
  holdOffDependents?: boolean;
}

/**
 * Takes `step` with `plugin` through the api; turning it on, or approving a newer version's scopes,
 * approves `approvedScopes` (the ones `scopesToApprove` names); uninstalling keeps or deletes its
 * `data`; turning off holds off the running plugins that need it only with `holdOffDependents`.
 */
export function takeStep(
  step: PluginStep,
  plugin: Plugin,
  { approvedScopes = [], data = 'keep', holdOffDependents = false }: StepChoices = {},
): Promise<StepOutcome> {
  const api = createApiClient();
  const params = { path: { name: plugin.name } };
  const done = (answer: Plugin | undefined) =>
    answer && { kind: 'done' as const, plugin: answer, warning: null };
  switch (step) {
    case 'install':
      return answered(api.POST('/api/v1/plugins/{name}/install', { params }), done);
    case 'enable':
      return answered(
        api.POST('/api/v1/plugins/{name}/enable', { params, body: { approvedScopes } }),
        done,
      );
    case 'approve':
      return answered(
        api.POST('/api/v1/plugins/{name}/approve-scopes', { params, body: { approvedScopes } }),
        done,
      );
    case 'disable':
      return answered(
        api.POST(
          '/api/v1/plugins/{name}/disable',
          holdOffDependents ? { params, body: { holdOffDependents } } : { params },
        ),
        (answer) => answer && { kind: 'done', plugin: answer.plugin, warning: answer.warning },
      );
    case 'uninstall':
      return answered(
        api.DELETE('/api/v1/plugins/{name}', { params: { ...params, query: { data } } }),
        (_, status) => (status === 204 ? { kind: 'uninstalled' } : undefined),
      );
  }
}

/**
 * Asks the api to turn `plugin` on before its approval pop-up opens, for a plugin whose needed
 * plugins aren't running, so a turn-on that can't happen is refused first: approving nothing, which writes
 * nothing while the api refuses it. Answers what came of it when that settles the step (refused
 * naming the plugins it needs or the settings to fill in, or on when nothing new needed
 * approving), else nothing, and the approval pop-up opens as usual.
 */
export async function turnOnFirst(plugin: Plugin): Promise<StepOutcome | undefined> {
  const outcome = await takeStep('enable', plugin);
  if (outcome.kind !== 'failed') return outcome;
  return outcome.needs || outcome.needsSettings ? outcome : undefined;
}

/**
 * The list after plugin `name` was uninstalled, as the api now lists it (a held-off plugin may
 * leave the list, or show as a folder that can't be read); if the api can't list it, `list` with
 * the plugin back to available, or without it when it was held off.
 */
export async function listAfterUninstall(list: PluginList, name: string): Promise<PluginList> {
  const listed = await listedNow();
  if (listed) return listed;
  return {
    ...list,
    plugins: list.plugins.flatMap((plugin) => {
      if (plugin.name !== name) return [plugin];
      if (heldOffStates.includes(plugin.state)) return [];
      return [
        {
          ...plugin,
          state: plugin.state === 'doesnt_fit' ? plugin.state : 'available',
          installed: null,
        },
      ];
    }),
  };
}

/** The list as the api now lists it; none when it doesn't answer. */
async function listedNow(): Promise<PluginList | undefined> {
  try {
    const { data } = await createApiClient().GET('/api/v1/plugins');
    return data;
  } catch {
    return undefined;
  }
}

/**
 * The list after a step answered with `plugin`: `list` with it in place, or when it needs other
 * plugins or others need it (whose needs it may have just met, or no longer meets), the list as the
 * api now lists it.
 */
export async function listAfterStep(list: PluginList, plugin: Plugin): Promise<PluginList> {
  const shown = withPlugin(list, plugin);
  if (plugin.requires.length === 0 && plugin.neededBy.length === 0) return shown;
  return (await listedNow()) ?? shown;
}

/** The states of an installed plugin held off by its folder or its data, which leaves the list once uninstalled. */
const heldOffStates: readonly Plugin['state'][] = [
  'missing',
  'cant_be_read',
  'update_failed',
  'data_newer',
];

/**
 * `list` with `plugin` in place of the one of its name; once it is installed, the data it kept
 * (its Kept row) is picked up, so no longer listed apart.
 */
export const withPlugin = (list: PluginList, plugin: Plugin): PluginList => ({
  ...list,
  plugins: list.plugins.map((shown) => (shown.name === plugin.name ? plugin : shown)),
  kept:
    plugin.installed === null ? list.kept : list.kept.filter(({ name }) => name !== plugin.name),
});

/** `list` without the Kept row of plugin `name`, whose kept data was deleted. */
export const withoutKept = (list: PluginList, name: string): PluginList => ({
  ...list,
  kept: list.kept.filter((kept) => kept.name !== name),
});

/**
 * Deletes for good the data plugin `name` kept in the organization ("Delete data" on its Kept
 * row): answers whether it was deleted, or the reason it was refused, to show in the pop-up.
 */
export async function deleteKeptData(
  name: string,
): Promise<{ kind: 'deleted' } | { kind: 'failed'; problem: string }> {
  const outcome = await answered(
    createApiClient().DELETE('/api/v1/plugins/{name}/data', { params: { path: { name } } }),
    (_, status) => (status === 204 ? { kind: 'uninstalled' } : undefined),
  );
  return outcome.kind === 'failed' ? outcome : { kind: 'deleted' };
}
