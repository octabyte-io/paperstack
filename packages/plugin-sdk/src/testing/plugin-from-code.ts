// A shared check's tiny plugin, run from its plain-text `index.js` as the real plugin stack runs
// the very same code, its one SDK import given from this SDK.
import { GiveUp, ItemFailed, type Plugin } from '../index.js';

/** What the plugin's one SDK import may name, as this SDK gives it. */
const given = { GiveUp, ItemFailed };

const sdkImport = /^import \{ ([\w, ]+) \} from '@octabyte-io\/paperstack-plugin-sdk';/u;

/** The plugin `code` (its `index.js`) exports. */
export function pluginFromCode(code: string): Plugin<never> {
  const imported = sdkImport.exec(code);
  const names = imported?.[1]?.split(', ') ?? [];
  if (!imported || names.some((name) => !(name in given))) {
    throw new Error('The check plugin’s code changed its import');
  }
  const body = code.slice(imported[0].length).replace('export default', 'return');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const made = new Function(...names, body) as (...values: unknown[]) => Plugin<never>;
  return made(...names.map((name) => given[name as keyof typeof given]));
}
