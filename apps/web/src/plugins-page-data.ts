import { askAsVisitor } from '@/ask-as-visitor';
import type { LoadRefusal } from '@/page-load';
import type { PluginList } from '@/plugin-list';

/**
 * Asks the api, as the visitor, for every plugin PaperStack found in its plugins folder; or why
 * not, as {@link askAsVisitor} says.
 */
export function loadPluginsPage(): Promise<PluginList | LoadRefusal> {
  return askAsVisitor((api, init) => api.GET('/api/v1/plugins', init));
}
