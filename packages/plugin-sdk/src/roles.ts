// PaperStack's role table: every action and which actions each role holds. It lives in the SDK so
// the api's role guard, a manifest's call `needs` and a plugin's own tests (`/testing`) follow the
// very same rules; the api reads it through the `/manifest` entry.

/** Every PaperStack action, such as `documents.edit`, in the order the `can` list gives them. */
export const actions = [
  'documents.view',
  'documents.download',
  'documents.upload',
  'documents.edit',
  'documents.delete',
  'documents.manageAccess',
  'trash.deleteForGood',
  'folders.manage',
  'folders.delete',
  'folders.manageAccess',
  'tags.create',
  'tags.manage',
  'fields.manage',
  'team.view',
  'team.invite',
  'team.changeRole',
  'team.deactivate',
  'organization.editSettings',
  'organization.export',
  'email.sendTest',
  'audit.view',
  'accessTokens.manageAll',
  'plugins.manage',
] as const;

/** One thing a role may do in PaperStack, such as `documents.edit`. */
export type Action = (typeof actions)[number];

/** A person's role in their organization. */
export type Role = 'owner' | 'admin' | 'member' | 'viewer';

const viewerActions: readonly Action[] = ['documents.view', 'documents.download'];

/** The actions each role holds. Owner and Admin hold the same; the Owner is only untouchable. */
const roleActions: Record<Role, ReadonlySet<Action>> = {
  owner: new Set(actions),
  admin: new Set(actions),
  member: new Set([
    ...viewerActions,
    'documents.upload',
    'documents.edit',
    'documents.delete',
    'documents.manageAccess',
    'folders.manage',
    'folders.manageAccess',
    'tags.create',
  ]),
  viewer: new Set(viewerActions),
};

/** Whether `role` holds `action`. */
export function roleHolds(role: Role, action: Action): boolean {
  return roleActions[role].has(action);
}
