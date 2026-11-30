import type { Officialness } from './official-plugins.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { frameAddressOf, type FramePage } from './plugin-frames.js';
import { addressOf } from './plugin-ui-files.js';
import type { Plugin } from './plugins.schemas.js';

/**
 * The settings section of `plugin` (ADR 0109), if its manifest lists one, with the settings calls
 * it may run, and its UI file addresses when it is `official` (`yes`), as only an official
 * plugin's section shows natively; else the address of its `frame` page, which draws it in a
 * sandboxed frame (ADR 0105); `null` for a plugin without one.
 */
export function settingsSectionOf(
  { manifest, ui }: Pick<FoundPlugin, 'manifest' | 'ui'>,
  official: Officialness,
  frame: FramePage | undefined,
): Plugin['settingsSection'] {
  const section = manifest.ui?.settingsSections?.[0];
  if (!section) return null;
  const native = official === 'yes';
  return {
    key: section.key,
    title: section.title,
    call: section.call ?? null,
    settingsCalls: (manifest.calls ?? [])
      .filter((call) => call.where === 'settings')
      .map(({ key }) => key),
    file: native ? addressOf(manifest.name, ui, 'file') : null,
    css: native ? addressOf(manifest.name, ui, 'css') : null,
    frame: native ? null : frameAddressOf(manifest.name, frame),
  };
}
