// Auto-tag's settings, as its manifest lists them: tagging on or off, and the name of each group's
// tag. PaperStack fills `ctx.settings` with the saved values, else the manifest's defaults.
import { type FileGroup, fileGroups } from './file-types.js';

/** The shape of `ctx.settings`: every setting has a default, so none is ever missing. */
export type AutoTagSettings = { readonly tagByFileType: boolean } & {
  readonly [Group in FileGroup as `${Group}Tag`]: string;
};

/**
 * The name of the tag `group` gets: its setting with the spaces trimmed and squeezed (as PaperStack
 * saves a tag name), or the group's name when that leaves nothing.
 */
export function tagNameOf(settings: AutoTagSettings, group: FileGroup): string {
  const name = settings[`${group}Tag`].replace(/\s+/gu, ' ').trim();
  return name === '' ? fileGroups[group].label : name;
}
