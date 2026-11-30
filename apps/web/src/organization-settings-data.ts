import { askAsVisitor } from '@/ask-as-visitor';
import type { OrganizationSettings } from '@/organization-form-state';
import type { LoadRefusal } from '@/page-load';

/**
 * Asks the api, as the visitor, for the organization's name, slug and logo; or why not, as
 * {@link askAsVisitor} says (`'not-allowed'` when the visitor's role may not edit the
 * organization's settings).
 */
export function loadOrganizationSettings(): Promise<OrganizationSettings | LoadRefusal> {
  return askAsVisitor((api, init) => api.GET('/api/v1/organization', init));
}
