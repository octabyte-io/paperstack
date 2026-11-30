import { HttpStatus, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import { type AuditBy, AuditRecorder, noOrigin, onCommandLine } from '../audit/recorder.js';
import { Brake } from '../brake/brake.js';
import { Database } from '../database/database.js';
import { memberships, organizations, users } from '../database/schema/index.js';
import { violates } from '../database/violates.js';
import { slugFromName } from '../organization/slug.js';
import { hashPassword } from '../passwords/password-hash.js';
import type { RequestOrigin } from '../sessions/signed-in.js';
import { SetupCode } from './setup-code.js';
import type { FinishSetupInput, FinishSetupResult, ServerSetupInput } from './setup.schemas.js';

/** The Postgres advisory lock held only while setup is being finished, so attempts never overlap. */
const setupLock = sql`hashtext('paperstack:setup')`;

export const setupAlreadyDone = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'setup_already_done',
    'Setup was already completed on this server.',
  );

const setupCodeInvalid = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'setup_code_invalid',
    "That code doesn't match. Copy it again from the api log; it changes when the api restarts.",
  );

const emailTaken = () =>
  validationFailed([{ field: 'email', message: 'A user with this email already exists.' }]);

/** Answers the error a failed creation throws, as the email being taken when that is why. */
const takenOrAsIs = (error: unknown): never => {
  throw violates(error, 'users_email_lower_unique') ? emailTaken() : error;
};

/** Setup: the one-time first step that creates the organization and its first owner. */
@Injectable()
export class SetupService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Setup');

  constructor(
    private readonly database: Database,
    private readonly setupCode: SetupCode,
    private readonly brake: Brake,
    private readonly audit: AuditRecorder,
  ) {}

  /** While setup isn't done, each boot makes a new setup code and logs it once. */
  async onApplicationBootstrap(): Promise<void> {
    if (await this.isDone()) return;
    const code = this.setupCode.make();
    this.logger.log(
      `Setup code: ${code} (enter it on the setup page; it changes when the api restarts)`,
    );
  }

  /** Setup is done once an organization exists; there is no separate flag. */
  async isDone(db: Pick<NodePgDatabase, 'select'> = this.database.db): Promise<boolean> {
    const found = await db.select({ id: organizations.id }).from(organizations).limit(1);
    return found.length > 0;
  }

  /**
   * Checks the setup code, then creates the organization, its owner and the owner's membership
   * together, recorded as `organization.set_up` by the new owner from `origin` (sending
   * `organization.created`): all of them or, on any failure, none.
   */
  async finish(
    input: FinishSetupInput,
    clientIp: string,
    origin: RequestOrigin,
  ): Promise<FinishSetupResult> {
    await this.brake.beforeSetup(clientIp);
    // No code means setup was finished since this api booted, or was already done at boot.
    if (!this.setupCode.shown) throw setupAlreadyDone();
    if (!this.setupCode.matches(input.setupCode)) {
      this.logger.warn('Wrong setup code entered');
      throw setupCodeInvalid();
    }
    const result = await this.create(input, (by) => ({ ...by, origin })).catch(takenOrAsIs);
    this.setupCode.discard();
    return result;
  }

  /**
   * Finishes setup from the server (`paperstack setup`, through the local-only door): the same as
   * {@link finish} without the setup code and the per-address brake, recorded as from the
   * server's command line. The setup code is left alone: "done" is decided by the database.
   */
  finishFromServer(input: ServerSetupInput): Promise<FinishSetupResult> {
    return this.create(input, onCommandLine).catch(takenOrAsIs);
  }

  /**
   * Creates the organization, its owner and their membership, recording `organization.set_up` by
   * the new owner as `from` places it (a browser's origin, or the server's command line).
   */
  private create(
    input: ServerSetupInput,
    from: (by: AuditBy) => AuditBy,
  ): Promise<FinishSetupResult> {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${setupLock})`);
      if (await this.isDone(tx)) throw setupAlreadyDone();
      const passwordHash = await hashPassword(input.password);
      const slug = slugFromName(input.organizationName);
      const [organization] = await tx
        .insert(organizations)
        .values({ name: input.organizationName, slug })
        .returning({ id: organizations.id, name: organizations.name });
      const [owner] = await tx
        .insert(users)
        .values({ name: input.ownerName, email: input.email, passwordHash })
        .returning({ id: users.id, name: users.name, email: users.email });
      if (!organization || !owner) throw new Error('An insert returned no row');
      await tx
        .insert(memberships)
        .values({ organizationId: organization.id, userId: owner.id, role: 'owner' });
      await this.audit.record(
        tx,
        from({
          organizationId: organization.id,
          doer: { kind: 'person', userId: owner.id, name: owner.name, email: owner.email },
          origin: noOrigin,
        }),
        {
          activity: 'organization.set_up',
          subject: { kind: 'organization', id: organization.id, name: organization.name },
          details: { slug },
          event: {},
        },
      );
      return { organization: { ...organization, slug }, owner };
    });
  }
}
