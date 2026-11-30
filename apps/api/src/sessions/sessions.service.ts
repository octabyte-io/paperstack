import { randomBytes } from 'node:crypto';
import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';
import { byPerson, personSubject } from '../audit/person.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Brake } from '../brake/brake.js';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { Database, type Transaction } from '../database/database.js';
import { linkHash } from '../database/link-token.js';
import { memberships, organizations, sessions, users } from '../database/schema/index.js';
import { frameOrganization } from '../organization/frame-organization.js';
import { hashPassword, needsRehash, verifyPassword } from '../passwords/password-hash.js';
import { actionsOf } from '../roles/actions.js';
import { membershipIsActive } from './active-membership.js';
import { signedInColumns } from './signed-in-columns.js';
import { listSessions } from './session-list.js';
import type {
  Me,
  SessionListQuery,
  SessionPage,
  SignedInAs,
  SignInInput,
} from './sessions.schemas.js';
import { capped } from '../sight/levels.js';
import { browserSessionOf, type RequestOrigin, type SignedInContext } from './signed-in.js';

/** A session ends after 14 days unused, and 30 days after sign-in whatever happens. */
const idleLimit = 14 * day;
const hardLimit = 30 * day;
/** A session is extended at most this often, so most requests only read it. */
const extendEvery = 60 * 60 * 1000;

/** When a session used at `now` ends: 14 days on, but never later than 30 days after it began. */
const endOf = (createdAt: Date, now: Date) =>
  new Date(Math.min(now.getTime() + idleLimit, createdAt.getTime() + hardLimit));

const invalidCredentials = () =>
  new ProblemException(
    HttpStatus.UNAUTHORIZED,
    'invalid_credentials',
    'Email or password is incorrect.',
  );

const sessionNotFound = () =>
  new ProblemException(HttpStatus.NOT_FOUND, 'session_not_found', 'No such session.');

const membershipDeactivated = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'membership_deactivated',
    "You've been deactivated on this team. Ask the owner or an admin.",
  );

/** A session's public id; anything else names no session. */
const SessionId = z.uuid();

/** Where a sign-in comes from, kept on the session. */
export interface SignInOrigin {
  ip: string | undefined;
  userAgent: string | undefined;
  /** The session token the browser already held, if any: that session is replaced. */
  presentedToken: string | undefined;
}

/** Where a sign-in comes from, as the audit log keeps it. */
export const recordedOrigin = ({ ip, userAgent }: SignInOrigin): RequestOrigin => ({
  ip: ip ?? null,
  userAgent: userAgent ?? null,
});

/** A new session: the token for the cookie, and when it ends. */
export interface NewSession {
  token: string;
  createdAt: Date;
  expiresAt: Date;
  signedInAs: SignedInAs;
}

/** A live session's signed-in context, and its new end when this visit extended it. */
interface FoundSession {
  /** Who the session's user is; where the request comes from is the guard's to add. */
  signedIn: Pick<SignedInContext, 'user' | 'membership'> & { session: { id: string } };
  extended?: { at: Date; expiresAt: Date };
}

/** Sessions: signing in, and finding who a session token belongs to. */
@Injectable()
export class SessionsService implements OnModuleInit {
  /** Verified against when there is no real hash, so an unknown email takes as long as a real one. */
  private dummyHash = '';
  private readonly logger = new Logger('Sessions');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly brake: Brake,
    private readonly audit: AuditRecorder,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyHash = await hashPassword(randomBytes(32).toString('base64url'));
  }

  /**
   * Checks the email and password and starts a new session. Every reason to refuse (unknown email,
   * wrong password, no password yet, no membership) gets the same answer; only the right password
   * on a deactivated membership is told so. Each refusal after the brake let the try through is
   * recorded as `user.sign_in_failed` (a failed sign-in that can't be recorded answers 500
   * instead), and a sign-in as `user.signed_in`.
   */
  async signIn(input: SignInInput, origin: SignInOrigin): Promise<NewSession> {
    await this.brake.beforeSignIn(input.email);
    const [found] = await this.database.db
      .select({
        ...signedInColumns,
        passwordHash: users.passwordHash,
        active: sql<boolean>`${membershipIsActive}`,
        organization: frameOrganization,
      })
      .from(users)
      .leftJoin(memberships, eq(memberships.userId, users.id))
      .leftJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(sql`lower(${users.email}) = lower(${input.email})`)
      .limit(1);
    const passwordHash = found?.passwordHash ?? null;
    // Passwords are hashed NFKC-normalized (see the password rulebook), so verify the same form.
    const password = input.password.normalize('NFKC');
    const matches = await verifyPassword(passwordHash ?? this.dummyHash, password);
    if (!found || passwordHash === null || !matches || !found.membership || !found.organization) {
      await this.brake.signInFailed(input.email, found?.user.id);
      await this.recordFailedSignIn(input.email, found, origin);
      throw invalidCredentials();
    }
    if (!found.active) {
      // Only told after the right password, so it can't be used to learn who is on the team; it
      // still counts as a failed try, so a deactivated membership can't be used to guess freely.
      await this.brake.signInFailed(input.email, found.user.id);
      await this.recordFailedSignIn(input.email, found, origin);
      throw membershipDeactivated();
    }
    await this.brake.signInSucceeded(input.email);
    const signedInAs = {
      user: found.user,
      membership: found.membership,
      organization: found.organization,
    };
    const upgradedHash = needsRehash(passwordHash) ? await this.rehash(password) : undefined;
    return this.database.db.transaction(async (tx) => {
      const session = await this.start(signedInAs, origin, { upgradedHash, tx });
      await this.audit.record(
        tx,
        byPerson(signedInAs.membership.organizationId, signedInAs.user, recordedOrigin(origin)),
        { activity: 'user.signed_in', subject: personSubject(signedInAs.user) },
      );
      return session;
    });
  }

  /**
   * Records a refused sign-in with the typed `email`, by someone not signed in, about `found`'s
   * user if the email is someone's. It goes in that user's organization's log; for an email
   * nobody has (or a user with no membership), in the install's one organization, if setup made it.
   */
  private async recordFailedSignIn(
    email: string,
    found:
      | { user: { id: string; name: string }; membership: { organizationId: string } | null }
      | undefined,
    origin: SignInOrigin,
  ): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const [install] = found?.membership
        ? [{ id: found.membership.organizationId }]
        : await tx
            .select({ id: organizations.id })
            .from(organizations)
            .orderBy(organizations.createdAt)
            .limit(1);
      if (!install) return;
      await this.audit.record(
        tx,
        {
          organizationId: install.id,
          doer: { kind: 'not_signed_in' },
          origin: recordedOrigin(origin),
        },
        {
          activity: 'user.sign_in_failed',
          // An email nobody has names nobody: the typed email stands in for the name.
          subject: found ? personSubject(found.user) : { kind: 'person', id: '', name: email },
          details: { email },
        },
      );
    });
  }

  /**
   * The just-verified password hashed with the current settings, or nothing if that fails: a
   * failed upgrade is logged and the sign-in goes ahead on the old hash.
   */
  private async rehash(password: string): Promise<string | undefined> {
    try {
      return await hashPassword(password);
    } catch (error) {
      this.logger.error(`Upgrading a password hash failed: ${String(error)}`);
      return undefined;
    }
  }

  /**
   * The signed-in context for a session token, or nothing when it is unknown or ended. A session
   * last seen over an hour ago is extended, and the new end returned so the cookie can follow;
   * otherwise the session is only read.
   */
  async find(token: string): Promise<FoundSession | undefined> {
    const now = this.clock.now();
    const [found] = await this.database.db
      .select({
        ...signedInColumns,
        session: { id: sessions.id },
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(memberships, eq(memberships.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, linkHash(token)),
          gt(sessions.expiresAt, now),
          membershipIsActive,
        ),
      )
      .limit(1);
    if (!found) return undefined;
    const { createdAt, lastSeenAt, ...signedIn } = found;
    if (now.getTime() - lastSeenAt.getTime() <= extendEvery) return { signedIn };
    const expiresAt = endOf(createdAt, now);
    await this.database.db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt })
      .where(eq(sessions.id, signedIn.session.id));
    return { signedIn, extended: { at: now, expiresAt } };
  }

  /** Signs the caller out: their session ends for good (its row is deleted), as `user.signed_out`. */
  async signOut(signedIn: SignedInContext): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      await tx.delete(sessions).where(eq(sessions.id, browserSessionOf(signedIn).id));
      await this.audit.record(tx, signedIn, {
        activity: 'user.signed_out',
        subject: personSubject(signedIn.user),
      });
    });
  }

  /**
   * One page of the browsers the signed-in user is signed in on right now: the asking one first,
   * then the others by when they were last active, newest first.
   */
  list(signedIn: SignedInContext, query: SessionListQuery): Promise<SessionPage> {
    return listSessions(
      this.database,
      this.clock.now(),
      { userId: signedIn.user.id, currentId: browserSessionOf(signedIn).id },
      query,
    );
  }

  /**
   * Ends another of the signed-in user's live browsers by its public id. Refuses the asking session
   * itself (`409 session_is_current`: that is sign out), and answers `404 session_not_found` alike
   * for a malformed, unknown, already ended or expired, or another user's id, so ids can't be probed.
   * Recorded as `user.other_sessions_signed_out` "one".
   */
  async endOtherSession(signedIn: SignedInContext, id: string): Promise<void> {
    if (id === browserSessionOf(signedIn).id) {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'session_is_current',
        "Use sign out to end this browser's session.",
      );
    }
    if (!SessionId.safeParse(id).success) throw sessionNotFound();
    await this.database.db.transaction(async (tx) => {
      const ended = await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.id, id),
            eq(sessions.userId, signedIn.user.id),
            gt(sessions.expiresAt, this.clock.now()),
          ),
        )
        .returning({ id: sessions.id });
      if (ended.length === 0) throw sessionNotFound();
      await this.recordOthersSignedOut(tx, signedIn, 'one');
    });
  }

  /**
   * Ends all of the signed-in user's other live browsers, recorded as
   * `user.other_sessions_signed_out` "all"; when there were none, nothing changes or is recorded.
   */
  async endOtherSessions(signedIn: SignedInContext): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const ended = await this.endUserSessions(signedIn.user.id, {
        except: browserSessionOf(signedIn).id,
        tx,
      });
      if (ended > 0) await this.recordOthersSignedOut(tx, signedIn, 'all');
    });
  }

  private recordOthersSignedOut(
    tx: Transaction,
    signedIn: SignedInContext,
    browsers: 'one' | 'all',
  ): Promise<void> {
    return this.audit.record(tx, signedIn, {
      activity: 'user.other_sessions_signed_out',
      subject: personSubject(signedIn.user),
      details: { browsers },
    });
  }

  /**
   * Ends all of the user's live sessions except `except`, and says how many ended (expired ones
   * are left to the sweep and not counted). Pass `tx` to run it inside the caller's own
   * transaction, so it rolls back with it.
   */
  async endUserSessions(
    userId: string,
    options: { except?: string; tx?: Transaction } = {},
  ): Promise<number> {
    const { except, tx = this.database.db } = options;
    const ended = await tx
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          gt(sessions.expiresAt, this.clock.now()),
          except === undefined ? undefined : ne(sessions.id, except),
        ),
      )
      .returning({ id: sessions.id });
    return ended.length;
  }

  /**
   * The signed-in user, their membership, their organization, what they may do and their level at
   * the top.
   */
  async describe(signedIn: SignedInContext): Promise<Me> {
    const [found] = await this.database.db
      .select({ organization: frameOrganization, defaultLevel: organizations.defaultLevel })
      .from(organizations)
      .where(eq(organizations.id, signedIn.membership.organizationId));
    if (!found) throw new Error('A membership points at no organization');
    const { role } = signedIn.membership;
    return {
      user: signedIn.user,
      membership: signedIn.membership,
      organization: found.organization,
      can: actionsOf(role),
      topLevel: capped(found.defaultLevel, role),
    };
  }

  /**
   * Starts a session for a user already known to be who they say, with no password check: signing
   * in (once the password matched), accepting an invite and changing a password all end here.
   * Stores a brand-new session in place of any the browser presented, and stamps the sign-in (and
   * an upgraded password hash) on the user, all together. Pass `tx` to run it inside the caller's
   * own transaction, so it rolls back with it.
   */
  async start(
    who: Omit<SignedInAs, 'can'>,
    origin: SignInOrigin,
    options: { upgradedHash?: string; tx?: Transaction } = {},
  ): Promise<NewSession> {
    const { upgradedHash, tx } = options;
    const signedInAs = { ...who, can: actionsOf(who.membership.role) };
    const userId = signedInAs.user.id;
    const token = randomBytes(32).toString('base64url');
    const createdAt = this.clock.now();
    const expiresAt = endOf(createdAt, createdAt);
    const store = async (db: Transaction) => {
      if (origin.presentedToken !== undefined) {
        await db.delete(sessions).where(eq(sessions.tokenHash, linkHash(origin.presentedToken)));
      }
      await db.insert(sessions).values({
        tokenHash: linkHash(token),
        userId,
        createdAt,
        lastSeenAt: createdAt,
        expiresAt,
        userAgent: origin.userAgent,
        ip: origin.ip,
      });
      await db
        .update(users)
        .set({ lastSignedInAt: createdAt, ...(upgradedHash && { passwordHash: upgradedHash }) })
        .where(eq(users.id, userId));
    };
    await (tx ? store(tx) : this.database.db.transaction(store));
    return { token, createdAt, expiresAt, signedInAs };
  }
}
