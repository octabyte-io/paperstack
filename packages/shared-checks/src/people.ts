// The people a check adds to its organization, each signed in through the real api-client, with
// the user id access names them by.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';

import { type Organization, unique } from './check.js';

/** Someone a check added: signed in as them, and who they are. */
export interface AddedPerson {
  readonly ps: PaperStack;
  readonly user: { readonly id: string; readonly name: string; readonly deactivated: false };
}

/** Adds a new Admin, Member or Viewer to `organization`, named after `role` unless `name` is given. */
export async function addPerson(
  organization: Organization,
  role: 'admin' | 'member' | 'viewer',
  name = unique(role === 'viewer' ? 'Vera Viewer' : role === 'member' ? 'Max Member' : 'Ada Admin'),
): Promise<AddedPerson> {
  const ps = await organization.addPerson({ name, role });
  const me = await ps.me.get();
  return { ps, user: { id: me.user.id, name: me.user.name, deactivated: false } };
}
