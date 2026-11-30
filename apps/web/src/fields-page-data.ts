import { askAsVisitor } from '@/ask-as-visitor';
import type { FieldList } from '@/field-list';
import type { LoadRefusal } from '@/page-load';

/**
 * Asks the api, as the visitor, for every field of the organization, in its order; or why not, as
 * {@link askAsVisitor} says.
 */
export function loadFieldsPage(): Promise<FieldList | LoadRefusal> {
  return askAsVisitor((api, init) => api.GET('/api/v1/fields', init));
}
