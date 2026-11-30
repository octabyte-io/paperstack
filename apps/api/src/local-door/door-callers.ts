import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { noOrigin } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { memberships, users } from '../database/schema/index.js';
import { type Action, rolesHolding } from '../roles/actions.js';
import { roleWords } from '../roles/role-words.js';
import { membershipIsActive } from '../sessions/active-membership.js';
import { signedInColumns } from '../sessions/signed-in-columns.js';
import type { SignedInContext } from '../sessions/signed-in.js';

/**
 * The reads the local-only door lets in for anyone, by operation id (ADR 0087): what the
 * `paperstack plugin` commands show and ask from. They act as the Owner unless they name who is
 * acting.
 */
const doorReads: ReadonlySet<string> = new Set([
  'listPlugins',
  'getPlugin',
  'getPluginDataSize',
  'getPluginSettings',
]);

/** What managing plugins is called in a refusal of who `--as` names. */
const managePlugins = 'manage plugins';

/**
 * The operations the door lets in only for the person `--as` names (ADR 0089), by operation id,
 * each with what doing it is called in a refusal of that person: the plugin changes, and
 * `paperstack export`'s own (ADR 0150), which acts on that person's exports, finding the folder it
 * is given as they see the folders. Anything on no list is refused.
 */
const doorForPerson: ReadonlyMap<string, string> = new Map([
  ...[
    'installPlugin',
    'enablePlugin',
    'approvePluginScopes',
    'disablePlugin',
    'uninstallPlugin',
    'deleteKeptPluginData',
    'savePluginSettings',
  ].map((id) => [id, managePlugins] as const),
  ...[
    'listFolders',
    'startExport',
    'getExport',
    'cancelExport',
    'downloadExport',
    'deleteExport',
  ].map((id) => [id, 'export'] as const),
]);

/**
 * First-run setup, by operation id: `paperstack setup` asks whether it is done and finishes it,
 * as nobody, since there is nobody yet. Its endpoints are public, so they need no caller.
 */
const doorSetup: ReadonlySet<string> = new Set(['getSetupState', 'finishSetupFromServer']);

/** A refusal of who `--as` names, as `403 not_allowed` with its own sentence: nothing is changed. */
const refused = (detail: string) =>
  new ProblemException(HttpStatus.FORBIDDEN, 'not_allowed', detail);

/** "an Admin", "a Member": a role as a sentence names it. */
const aRole = (role: string) => (/^[AEIOU]/.test(role) ? `an ${role}` : `a ${role}`);

/** "the Owner or an Admin": the roles holding `action`, as a sentence names them. */
function whoMay(action: Action): string {
  const words = rolesHolding(action).map((role) =>
    role === 'owner' ? 'the Owner' : aRole(roleWords[role]),
  );
  return words.length < 2
    ? (words[0] ?? 'nobody')
    : `${words.slice(0, -1).join(', ')} or ${words.at(-1) ?? ''}`;
}
/**
 * Who a request through the local-only door is: no password or token, since opening the door's
 * socket file takes a shell in the api's container. A read acts for the install's one
 * organization, as its Owner, and records nothing; a change, and every export operation, acts for
 * the person `--as` names, checked as the web checks them. Either way the call is marked as from the command line.
 */
@Injectable()
export class DoorCallers {
  constructor(private readonly database: Database) {}

  /**
   * The caller of operation `operationId` (which needs `action`) through the door, acting for the
   * email `as` when it changes something: `403 not_allowed` for an operation the door doesn't let
   * in or for who `as` names, `401 not_signed_in` for a read while setup isn't done (there is no
   * organization yet). First-run setup has no caller.
   */
  async callerOf(
    operationId: string | undefined,
    action: Action | undefined,
    as: string | undefined,
  ): Promise<SignedInContext | undefined> {
    if (operationId !== undefined && doorSetup.has(operationId)) return undefined;
    const forPerson = operationId === undefined ? undefined : doorForPerson.get(operationId);
    if (forPerson === undefined && (operationId === undefined || !doorReads.has(operationId))) {
      throw refused('This can’t be done through the command line.');
    }
    // A read naming who is acting is theirs, so a change is refused before anything is asked.
    if (forPerson !== undefined || as !== undefined) {
      return this.acting(action, as, forPerson ?? managePlugins);
    }
    const [owner] = await this.database.db
      .select(signedInColumns)
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.role, 'owner'), membershipIsActive))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    if (!owner) {
      throw new ProblemException(
        HttpStatus.UNAUTHORIZED,
        'not_signed_in',
        'Setup isn’t done yet, so there is no organization to read.',
      );
    }
    return this.contextOf(owner);
  }

  /**
   * The person the email `as` names (ignoring case), when their membership is active and their
   * role holds `action`, as the web checks them; each refusal says which it is, calling what they
   * would do `doing` ("manage plugins").
   */
  private async acting(
    action: Action | undefined,
    as: string | undefined,
    doing: string,
  ): Promise<SignedInContext> {
    if (as === undefined || as === '') throw refused('Say who you are with --as <email>.');
    const [person] = await this.database.db
      .select({ ...signedInColumns, deactivatedAt: memberships.deactivatedAt })
      .from(users)
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(sql`lower(${users.email}) = lower(${as})`)
      .orderBy(sql`${memberships.deactivatedAt} is not null`, asc(memberships.createdAt))
      .limit(1);
    if (!person) throw refused(`No user with the email ${as}.`);
    if (action === undefined) throw refused('This can’t be done through the command line.');
    const { deactivatedAt, ...caller } = person;
    if (deactivatedAt !== null) {
      throw refused(`${as} is deactivated, so they can’t ${doing}.`);
    }
    const { role } = caller.membership;
    if (!rolesHolding(action).includes(role)) {
      throw refused(`${as} is ${aRole(roleWords[role])}. Only ${whoMay(action)} can ${doing}.`);
    }
    return this.contextOf(caller);
  }

  /** The signed-in context of `caller` through the door: from the server, on the command line. */
  private contextOf(caller: Pick<SignedInContext, 'user' | 'membership'>): SignedInContext {
    return {
      ...caller,
      session: null,
      accessToken: null,
      plugin: null,
      // From the server itself: no IP and no user agent.
      origin: noOrigin,
      fromCommandLine: true,
    };
  }
}
