import type { PillTone } from '@paperstack/ui/components/pill';
import type { paths } from '@/lib/api/schema.gen';
import type { Membership } from '@/team-list';

// Every role as the web shows it, in one place. Display wording only: what anyone may see or do is
// always decided by the api and its `can` list.

/** Any role a membership can have. */
export type Role = Membership['role'];

/** A role that can be given by invite or role change (never Owner), from the api's generated types. */
export type GivableRole = NonNullable<
  paths['/api/v1/invites']['post']['requestBody']['content']['application/json']['role']
>;

/** How the web shows one role. */
interface RoleFacts {
  name: string;
  tone: PillTone;
  /** What the role holds over the role just below it, as the lowering question lists it. */
  over: string[];
}

/** How the web shows a role that can be given: also what it can do, in one line. */
interface GivableRoleFacts extends RoleFacts {
  summary: string;
}

const owner: RoleFacts = { name: 'Owner', tone: 'warning', over: [] };

const givable: Record<GivableRole, GivableRoleFacts> = {
  admin: {
    name: 'Admin',
    tone: 'accent',
    summary: 'Everything: documents, team, roles and settings.',
    over: [
      'open the Team page or invite people',
      'change roles',
      'deactivate people',
      'change organization settings',
    ],
  },
  member: {
    name: 'Member',
    tone: 'success',
    summary: 'View, download and upload documents.',
    over: ['upload documents'],
  },
  viewer: {
    name: 'Viewer',
    tone: 'neutral',
    summary: 'Only view and download documents.',
    over: [],
  },
};

const roles: Record<Role, RoleFacts> = { owner, ...givable };

/** Every role, highest first: Owner > Admin > Member > Viewer. */
export const highestFirst: readonly [Role, ...Role[]] = ['owner', 'admin', 'member', 'viewer'];

/** How the web shows `role`: its name, such as "Viewer", and its pill's tone. */
export function roleFacts(role: Role): RoleFacts {
  return roles[role];
}

/** Whether `role` is higher than `than` in Owner > Admin > Member > Viewer. */
export function isHigher(role: Role, than: Role): boolean {
  return highestFirst.indexOf(role) < highestFirst.indexOf(than);
}

/** What someone moved from `from` down to `to` stops being able to do, lowest role's first. */
export function losesWhenLowered(from: Role, to: Role): string[] {
  return highestFirst
    .filter((role) => isHigher(role, to) && !isHigher(role, from))
    .reverse()
    .flatMap((role) => roles[role].over);
}

/** One choice in the role picker. */
export interface RoleChoice {
  role: GivableRole;
  name: string;
  /** What the role can do, in one line. */
  summary: string;
}

/** The picker's choice for `role`. */
export function roleChoice(role: GivableRole): RoleChoice {
  return { role, name: givable[role].name, summary: givable[role].summary };
}

/** The roles the role picker offers, highest first, with their one-line summaries. */
export const roleChoices: readonly RoleChoice[] = (['admin', 'member', 'viewer'] as const).map(
  roleChoice,
);

/** The role the invite form starts on: the common case needs no extra click. */
export const firstInviteRole: GivableRole = 'member';
