import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { validationFailed } from '../api-pattern/validation.js';
import { personSubject } from '../audit/person.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Brake } from '../brake/brake.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { namedInLog } from '../mail/recipient.js';
import { organizations, passwordResets, users } from '../database/schema/index.js';
import { frameOrganization } from '../organization/frame-organization.js';
import { CurrentPassword } from '../passwords/current-password.js';
import { hashPassword } from '../passwords/password-hash.js';
import { passwordLike } from '../passwords/password-rules.js';
import type { NewSession, SignInOrigin } from '../sessions/sessions.service.js';
import { SessionsService } from '../sessions/sessions.service.js';
import { browserSessionOf, type SignedInContext } from '../sessions/signed-in.js';
import { PasswordChangedNotice } from '../passwords/password-changed-notice.js';
import type { ChangePasswordInput } from './password-change.schemas.js';

/** Changing your own password while signed in. */
@Injectable()
export class PasswordChangeService {
  private readonly logger = new Logger('Password change');

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly brake: Brake,
    private readonly sessions: SessionsService,
    private readonly notice: PasswordChangedNotice,
    private readonly audit: AuditRecorder,
    private readonly currentPassword: CurrentPassword,
  ) {}

  /**
   * Changes the signed-in user's password, once the new one passes the rules and the current one
   * is right. A wrong current password counts with wrong sign-ins for the user's email, and is
   * refused while that email is paused. Together: saves the new password, kills any reset link of
   * the user's, ends their other sessions and moves `origin`'s browser to a brand-new session, which
   * it answers, recorded as `user.password_changed` (the sessions it ends and starts are not). Then clears the email's wrong sign-ins and, after the answer, sends the
   * password-changed notice.
   */
  async change(
    signedIn: SignedInContext,
    input: ChangePasswordInput,
    origin: SignInOrigin,
  ): Promise<NewSession> {
    const { user, membership } = signedIn;
    const unlike = passwordLike(input.newPassword, user.email, 'email');
    if (unlike) throw validationFailed([{ field: 'newPassword', message: unlike }]);
    await this.currentPassword.check(user, input.currentPassword);
    const [found] = await this.database.db
      .select({ organization: frameOrganization })
      .from(organizations)
      .where(eq(organizations.id, membership.organizationId));
    if (!found) throw new Error('A signed-in membership has no organization row');
    const passwordHash = await hashPassword(input.newPassword);
    const now = this.clock.now();
    const { session, ended } = await this.database.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, user.id));
      await tx.delete(passwordResets).where(eq(passwordResets.userId, user.id));
      const others = await this.sessions.endUserSessions(user.id, {
        except: browserSessionOf(signedIn).id,
        tx,
      });
      const started = await this.sessions.start(
        { user, membership, organization: found.organization },
        origin,
        { tx },
      );
      await this.audit.record(tx, signedIn, {
        activity: 'user.password_changed',
        subject: personSubject(user),
      });
      return { session: started, ended: others };
    });
    await this.brake.passwordChanged(user.email);
    this.logger.log(
      `Password changed for ${namedInLog(user.id)}, ${String(ended)} other sessions ended`,
    );
    this.notice.sendAfterReply(
      { userId: user.id, email: user.email, organizationName: found.organization.name },
      now,
    );
    return session;
  }
}
