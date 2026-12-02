import { headers } from 'next/headers';
import { type Manager, roleSeesEverything } from '@/folder-access';
import type { paths } from '@/lib/api/schema.gen';
import type { ListedUser } from '@/user-list';

/** Who is signed in, as `GET /api/v1/me` tells it: the user, their membership and organization. */
export type SignedIn = paths['/api/v1/me']['get']['responses'][200]['content']['application/json'];

/** An action a role may hold, such as `documents.upload` (the api's names, from its OpenAPI document). */
export type Action = SignedIn['can'][number];

/**
 * Whether the signed-in person may do `action`, from the `can` list the api sends; no when nobody
 * is signed in. Pages ask this and pass plain yes/no props down; components never read `can`.
 */
export function can(signedIn: SignedIn | undefined, action: Action): boolean {
  return signedIn?.can.includes(action) ?? false;
}

/**
 * Whether the signed-in person is the Owner or an Admin, who see everything: their moves may let
 * more people see something, after a warning. No when nobody is signed in.
 */
export function seesEverything(signedIn: SignedIn | undefined): boolean {
  return signedIn !== undefined && roleSeesEverything(signedIn.membership.role);
}

/**
 * The signed-in person as a manager of folder access, when their role may change who has access
 * (`folders.manageAccess`); none otherwise. Their level on each folder says where they manage it.
 */
export function accessManager(signedIn: SignedIn | undefined): Manager | undefined {
  if (!signedIn || !can(signedIn, 'folders.manageAccess')) return undefined;
  return { userId: signedIn.user.id, seesEverything: seesEverything(signedIn) };
}

/**
 * What a document's details panel may offer the signed-in person (the page's yes/no props), and
 * who they are, whom "Me" in a user field picks.
 */
export interface DocumentAccess {
  /** Whether they may edit a document's details (`documents.edit`). */
  canEdit: boolean;
  /** Whether they may download documents and their versions (`documents.download`). */
  canDownload: boolean;
  /** Whether they may make new tags (`tags.create`). */
  canCreateTags: boolean;
  /** Whether they may move documents to the trash (`documents.delete`). */
  canDelete: boolean;
  /** Whether their role may change who has access to a document (`documents.manageAccess`). */
  canManageAccess?: boolean | undefined;
  /** Whether they see everything (the Owner and Admins), so may move a document to more people. */
  seesEverything?: boolean | undefined;
  /** Whether they may read the audit log (`audit.view`), so see a document's Activity tab. */
  canViewAudit?: boolean | undefined;
  /** The signed-in user, whom "Me" in a user field picks. */
  me?: ListedUser | undefined;
  /** The person looking, as plugin sections are told of them; plugin sections show only with them. */
  person?: PersonLooking | undefined;
}

/** The person looking at a page, as a plugin section is told of them: who, their role, its actions. */
export interface PersonLooking {
  id: string;
  name: string;
  role: SignedIn['membership']['role'];
  /** The actions their role holds, which a section's `can()` answers from. */
  can: readonly Action[];
}

/** What `signedIn` may do with a document's details panel, and who they are; nothing for nobody. */
export function documentAccess(signedIn: SignedIn | undefined): DocumentAccess {
  return {
    canEdit: can(signedIn, 'documents.edit'),
    canDownload: can(signedIn, 'documents.download'),
    canCreateTags: can(signedIn, 'tags.create'),
    canDelete: can(signedIn, 'documents.delete'),
    canManageAccess: can(signedIn, 'documents.manageAccess'),
    seesEverything: seesEverything(signedIn),
    canViewAudit: can(signedIn, 'audit.view'),
    me: signedIn && {
      id: signedIn.user.id,
      name: signedIn.user.name,
      email: signedIn.user.email,
      deactivated: false,
    },
    person: personLooking(signedIn),
  };
}

/** `signedIn` as a plugin section is told of them; nobody for nobody. */
export function personLooking(signedIn: SignedIn | undefined): PersonLooking | undefined {
  return (
    signedIn && {
      id: signedIn.user.id,
      name: signedIn.user.name,
      role: signedIn.membership.role,
      can: signedIn.can,
    }
  );
}

/**
 * The internal request header the proxy hands the signed-in person to pages with. The proxy always
 * removes any copy a visitor sent, so pages can trust it.
 */
export const signedInHeader = 'x-paperstack-signed-in';

/** The header value for `signedIn` (encoded: header values can't carry every character in a name). */
export function encodeSignedIn(signedIn: SignedIn): string {
  return encodeURIComponent(JSON.stringify(signedIn));
}

/**
 * Who is signed in for the page being rendered, or `undefined` on pages the proxy lets anyone see
 * (such as `/status`). The one way pages learn this; they never check sign-in themselves.
 */
export async function getSignedIn(): Promise<SignedIn | undefined> {
  const value = (await headers()).get(signedInHeader);
  return value === null ? undefined : (JSON.parse(decodeURIComponent(value)) as SignedIn);
}
