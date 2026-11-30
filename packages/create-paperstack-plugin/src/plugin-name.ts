// The plugin name rule of the manifest (taken from the SDK, so the scaffold and PaperStack always
// agree), the fixed name offered for a name that breaks it, and the display name built from a name.
import { nameLength, namePattern } from '@octabyte-io/paperstack-plugin-sdk/manifest';

/** The name rule, in one line. */
export const nameRule = `A plugin name is ${String(nameLength.min)} to ${String(nameLength.max)} lowercase letters, digits and single dashes, starting with a letter and not ending with a dash.`;

/** Whether `name` follows the plugin name rule. */
export function isPluginName(name: string): boolean {
  return (
    name.length >= nameLength.min &&
    name.length <= nameLength.max &&
    new RegExp(namePattern, 'u').test(name)
  );
}

/**
 * `name` made to follow the rule: lower-cased, each run of other characters turned into one dash,
 * and anything before the first letter or after the last letter or digit dropped (`My_OCR` becomes
 * `my-ocr`). Undefined when nothing that follows the rule is left.
 */
export function fixedPluginName(name: string): string | undefined {
  const fixed = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^[^a-z]+/u, '')
    .replace(/-+$/u, '')
    .slice(0, nameLength.max)
    .replace(/-+$/u, '');
  return isPluginName(fixed) ? fixed : undefined;
}

/** The display name suggested for the plugin name `name`: its words title-cased ("Ocr Helper"). */
export function suggestedDisplayName(name: string): string {
  return name
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
