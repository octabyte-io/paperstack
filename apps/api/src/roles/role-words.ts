import type { MembershipRole } from '../database/schema/index.js';

/** Each role as people read it, in sentences and lists. */
export const roleWords: Record<MembershipRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
};
