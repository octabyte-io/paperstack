import { askPluginCall } from '@/components/plugins/plugin-ui-registry';
import { type PluginUI, type SectionCallOutcome, sectionCallOutcome } from '@/plugin-ui';

/**
 * Runs `plugin`'s call `name` with `input` for its settings section (ADR 0109): with no document,
 * and only when it is one of the plugin's `settingsCalls`; any other call (a document call among
 * them) is refused without asking the api.
 */
export function askSettingsCall(
  plugin: Pick<PluginUI, 'name' | 'displayName'>,
  settingsCalls: readonly string[],
  name: string,
  input: unknown,
): Promise<SectionCallOutcome> {
  if (!settingsCalls.includes(name))
    return Promise.resolve({
      ok: false,
      code: 'not_allowed',
      message: `Only ${plugin.displayName}’s settings calls run here.`,
    });
  return askPluginCall({ plugin, call: name, input }, (status, body) =>
    sectionCallOutcome(plugin, status, body),
  );
}
